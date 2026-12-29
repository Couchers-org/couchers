import json
import logging
from collections.abc import Sequence
from datetime import UTC, date, datetime

import grpc
from geoalchemy2.shape import from_shape
from google.protobuf import empty_pb2, wrappers_pb2
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry
from sqlalchemy import and_, func, select, tuple_, union_all
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session
from sqlalchemy.sql import exists, update

from couchers import urls
from couchers.context import CouchersContext
from couchers.db import get_parent_node_at_location, session_scope
from couchers.experimentation_sql import feature_value_sql, record_sql_exposures
from couchers.helpers.clusters import CHILD_NODE_TYPE, busiest_user_neighbourhood_location, create_cluster, create_node
from couchers.helpers.year_recap import STAY_STATUSES, recap_period_end, recap_year
from couchers.jobs.enqueue import queue_job
from couchers.jobs.handlers import check_communities
from couchers.materialized_views import ClusterSubscriptionCount, LiteUser
from couchers.models import (
    Cluster,
    CommunityCheckRun,
    CommunityIssue,
    CommunityIssuePriority,
    EventCommunityInviteRequest,
    EventOccurrence,
    HostRequest,
    Node,
    NodeType,
    User,
    UserActivity,
    UserBadge,
    Volunteer,
    YearRecapSnapshot,
)
from couchers.models.notifications import Notification, NotificationTopicAction
from couchers.models.postal_verification import PostalVerificationAttempt
from couchers.notifications.notify import PendingNotification, notify, notify_many
from couchers.postal.my_postcard import download_pdf
from couchers.proto import communities_pb2, editor_pb2, editor_pb2_grpc, notification_data_pb2, postal_verification_pb2
from couchers.proto.internal import jobs_pb2
from couchers.resources import get_static_badge_dict
from couchers.servicers.communities import api2nodetype, community_to_pb, nodetype2api
from couchers.servicers.events import (
    generate_event_create_notifications,
    get_users_to_notify_for_new_event,
    is_community_too_large_for_event_notifications,
)
from couchers.servicers.postal_verification import postalverificationstatus2pb
from couchers.servicers.public import format_volunteer_link
from couchers.utils import (
    Timestamp_from_datetime,
    date_to_api,
    dt_id_from_page_token,
    dt_id_to_page_token,
    not_none,
    now,
    parse_date,
    strip_text,
    to_aware_datetime,
)

logger = logging.getLogger(__name__)

MAX_PAGINATION_LENGTH = 250

communityissuepriority2api = {
    CommunityIssuePriority.high: editor_pb2.COMMUNITY_ISSUE_PRIORITY_HIGH,
    CommunityIssuePriority.medium: editor_pb2.COMMUNITY_ISSUE_PRIORITY_MEDIUM,
    CommunityIssuePriority.low: editor_pb2.COMMUNITY_ISSUE_PRIORITY_LOW,
}


def load_community_geom(geojson: str, context: CouchersContext) -> BaseGeometry:
    geom = shape(json.loads(geojson))

    if geom.geom_type != "MultiPolygon":
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:no_multipolygon")

    return geom


def _get_event_occurrence(session: Session, occurrence_id: int, context: CouchersContext) -> EventOccurrence:
    # unfiltered by moderation state and deletion: editors need to fix up any event
    occurrence = session.execute(
        select(EventOccurrence).where(EventOccurrence.id == occurrence_id)
    ).scalar_one_or_none()
    if not occurrence:
        context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")
    return occurrence


def _event_community_candidate_to_pb(
    session: Session, occurrence: EventOccurrence, node: Node, context: CouchersContext
) -> editor_pb2.EventCommunityCandidate:
    users_to_notify, node_id = get_users_to_notify_for_new_event(session, occurrence, node)
    return editor_pb2.EventCommunityCandidate(
        community=community_to_pb(session, node, context),
        approx_users_to_notify=len(users_to_notify),
        too_large_for_notifications=is_community_too_large_for_event_notifications(node),
        notifies_by_proximity=node_id is None,
    )


def event_community_info_to_pb(
    session: Session, occurrence: EventOccurrence, context: CouchersContext
) -> editor_pb2.EventCommunityInfo:
    event = occurrence.event
    smallest_local_node = get_parent_node_at_location(session, occurrence.geom)

    return editor_pb2.EventCommunityInfo(
        event_id=occurrence.id,
        title=event.title,
        event_url=urls.event_link(occurrence_id=occurrence.id, slug=event.slug),
        creator_user_id=occurrence.creator_user_id,
        address=occurrence.address,
        occurrence_count=event.occurrences.count(),
        current=_event_community_candidate_to_pb(session, occurrence, event.parent_node, context),
        smallest_local=(
            _event_community_candidate_to_pb(session, occurrence, smallest_local_node, context)
            if smallest_local_node
            else None
        ),
        is_in_smallest_local_community=smallest_local_node is not None
        and smallest_local_node.id == event.parent_node_id,
    )


def _optional_double(value: float | None) -> wrappers_pb2.DoubleValue | None:
    return wrappers_pb2.DoubleValue(value=value) if value is not None else None


def community_issues_to_pb(session: Session, issues: Sequence[CommunityIssue]) -> list[editor_pb2.CommunityIssue]:
    node_ids = {issue.node_id for issue in issues} | {issue.other_node_id for issue in issues if issue.other_node_id}
    rows = session.execute(
        select(Node.id, Node.node_type, Cluster.name, Cluster.slug, func.coalesce(ClusterSubscriptionCount.count, 0))
        .outerjoin(Cluster, and_(Cluster.parent_node_id == Node.id, Cluster.is_official_cluster))
        .outerjoin(ClusterSubscriptionCount, ClusterSubscriptionCount.cluster_id == Cluster.id)
        .where(Node.id.in_(node_ids))
    ).all()
    communities = {
        node_id: editor_pb2.CommunityIssueCommunity(
            community_id=node_id,
            name=name or "",
            slug=slug or "",
            node_type=nodetype2api[node_type],
            member_count=member_count,
        )
        for node_id, node_type, name, slug, member_count in rows
    }
    return [
        editor_pb2.CommunityIssue(
            issue_id=issue.id,
            rule=issue.rule,
            priority=communityissuepriority2api[issue.priority],
            community=communities[issue.node_id],
            other=communities[issue.other_node_id] if issue.other_node_id else None,
            area_km2=_optional_double(issue.area_km2),
            share=_optional_double(issue.share),
            details=issue.details,
            area_geojson=issue.area_geojson or "",
            first_seen=Timestamp_from_datetime(issue.first_seen),
            last_seen=Timestamp_from_datetime(issue.last_seen),
            resolved=Timestamp_from_datetime(issue.resolved) if issue.resolved else None,
        )
        for issue in issues
    ]


def volunteer_to_pb(session: Session, volunteer: Volunteer) -> editor_pb2.Volunteer:
    """Convert a Volunteer model to the editor protobuf message."""
    lite_user = session.execute(select(LiteUser).where(LiteUser.id == volunteer.user_id)).scalar_one()
    board_members = set(get_static_badge_dict()["board_member"])

    return editor_pb2.Volunteer(
        user_id=volunteer.user_id,
        name=volunteer.display_name or lite_user.name,
        username=lite_user.username,
        is_board_member=lite_user.id in board_members,
        role=volunteer.role,
        location=volunteer.display_location or lite_user.city,
        img=urls.media_url(filename=lite_user.avatar_filename, size="thumbnail") if lite_user.avatar_filename else None,
        sort_key=volunteer.sort_key,
        started_volunteering=date_to_api(volunteer.started_volunteering),
        stopped_volunteering=date_to_api(volunteer.stopped_volunteering) if volunteer.stopped_volunteering else None,
        show_on_team_page=volunteer.show_on_team_page,
        **format_volunteer_link(volunteer, lite_user.username),
    )


def generate_new_blog_post_notifications(payload: jobs_pb2.GenerateNewBlogPostNotificationsPayload) -> None:
    with session_scope() as session:
        all_users_ids = session.execute(select(User.id).where(User.is_visible)).scalars().all()
        for user_id in all_users_ids:
            notify(
                session,
                user_id=user_id,
                topic_action=NotificationTopicAction.general__new_blog_post,
                key=payload.url,
                data=notification_data_pb2.GeneralNewBlogPost(
                    url=payload.url,
                    title=payload.title,
                    blurb=payload.blurb,
                ),
            )


def generate_patron_feature_notifications(payload: jobs_pb2.GeneratePatronFeatureNotificationsPayload) -> None:
    with session_scope() as session:
        recipients = select(User.id).where(User.is_visible)
        if payload.test_user_ids:
            recipients = recipients.where(User.id.in_(payload.test_user_ids))
        else:
            recipients = recipients.where(exists().where(UserBadge.user_id == User.id, UserBadge.badge_id == "patron"))
        # once per member and feature, so sending again (or after a test send) tells no one twice
        recipients = recipients.where(
            ~exists().where(
                Notification.user_id == User.id,
                Notification.topic_action == NotificationTopicAction.general__patron_feature,
                Notification.key == payload.feature_name,
            )
        )
        user_ids = session.execute(recipients.order_by(User.id)).scalars().all()
        notify_many(
            session,
            [
                PendingNotification(
                    user_id=user_id,
                    topic_action=NotificationTopicAction.general__patron_feature,
                    key=payload.feature_name,
                    data=notification_data_pb2.GeneralPatronFeature(
                        feature_name=payload.feature_name,
                        description=payload.description,
                        url=payload.url,
                        push_summary=payload.push_summary,
                    ),
                )
                for user_id in user_ids
            ],
        )


def generate_year_recap_notifications(payload: jobs_pb2.GenerateYearRecapNotificationsPayload) -> None:
    with session_scope() as session:
        recap_enabled = feature_value_sql("couchers_year_recap_enabled", False, YearRecapSnapshot.user_id)
        candidates = (
            select(YearRecapSnapshot.user_id)
            .join(User, User.id == YearRecapSnapshot.user_id)
            .where(User.is_visible)
            .where(YearRecapSnapshot.year == payload.year)
            .where(YearRecapSnapshot.notified.is_(False))
        )
        record_sql_exposures(session, recap_enabled, candidates, lambda enabled: enabled)
        user_ids = (
            session.execute(candidates.where(recap_enabled.value).order_by(YearRecapSnapshot.user_id)).scalars().all()
        )

        # members who fell off (their last stay was before this year) get the "remember" wording
        stays = union_all(
            select(HostRequest.host_user_id.label("user_id"), HostRequest.from_date).where(
                HostRequest.status.in_(STAY_STATUSES)
            ),
            select(HostRequest.surfer_user_id.label("user_id"), HostRequest.from_date).where(
                HostRequest.status.in_(STAY_STATUSES)
            ),
        ).subquery()
        last_stays: dict[int, date] = dict(
            session.execute(select(stays.c.user_id, func.max(stays.c.from_date)).group_by(stays.c.user_id)).all()
        )

        def last_stay_year(user_id: int) -> int:
            last_stay = last_stays.get(user_id)
            return last_stay.year if last_stay and last_stay.year < payload.year else 0

        # members who didn't use the site this year get the "what's new" wording
        active = set(
            session.execute(
                select(UserActivity.user_id)
                .where(UserActivity.period >= datetime(payload.year, 1, 1, tzinfo=UTC))
                .where(UserActivity.period < recap_period_end())
                .distinct()
            ).scalars()
        )

        notify_many(
            session,
            [
                PendingNotification(
                    user_id=user_id,
                    topic_action=NotificationTopicAction.general__year_recap,
                    key=str(payload.year),
                    data=notification_data_pb2.GeneralYearRecap(
                        year=payload.year,
                        last_stay_year=last_stay_year(user_id),
                        inactive=not last_stay_year(user_id) and user_id not in active,
                    ),
                )
                for user_id in user_ids
            ],
        )
        session.execute(
            update(YearRecapSnapshot)
            .where(YearRecapSnapshot.year == payload.year)
            .where(YearRecapSnapshot.user_id.in_(user_ids))
            .values(notified=True)
        )


class Editor(editor_pb2_grpc.EditorServicer):
    def CreateCommunity(
        self, request: editor_pb2.CreateCommunityReq, context: CouchersContext, session: Session
    ) -> communities_pb2.Community:
        geom = load_community_geom(request.geojson, context)

        parent_node_id = request.parent_node_id if request.parent_node_id != 0 else None
        if parent_node_id is not None:
            parent_node = session.execute(select(Node).where(Node.id == parent_node_id)).scalar_one_or_none()
            if not parent_node:
                context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:parent_node_not_found")
            parent_type = parent_node.node_type
        else:
            parent_type = None
        if request.node_type == communities_pb2.NODE_TYPE_UNSPECIFIED:
            node_type = CHILD_NODE_TYPE[parent_type]
        else:
            node_type = api2nodetype[request.node_type]
            if parent_type is None:
                valid = node_type == NodeType.world
            else:
                valid = node_type.value > parent_type.value
            if not valid:
                context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:node_type_not_below_parent")
        node = create_node(session, geom, parent_node_id, node_type)
        main_page_geom = (
            busiest_user_neighbourhood_location(session, node)
            if request.set_main_page_location_from_busiest_user_neighbourhood
            else None
        )
        create_cluster(
            session,
            node.id,
            strip_text(request.name),
            strip_text(request.description),
            context.user_id,
            request.admin_ids,
            True,
            main_page_geom=main_page_geom,
            small_community_features_enabled=(
                request.small_community_features_enabled.value
                if request.HasField("small_community_features_enabled")
                else True
            ),
        )

        return community_to_pb(session, node, context)

    def UpdateCommunity(
        self, request: editor_pb2.UpdateCommunityReq, context: CouchersContext, session: Session
    ) -> communities_pb2.Community:
        node = session.execute(select(Node).where(Node.id == request.community_id)).scalar_one_or_none()
        if not node:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "community_not_found")
        cluster = node.official_cluster

        if name := strip_text(request.name):
            cluster.name = name

        if description := strip_text(request.description):
            cluster.description = description

        if request.geojson:
            geom = load_community_geom(request.geojson, context)

            node.geom = from_shape(geom)

        if request.parent_node_id != 0:
            node.parent_node_id = request.parent_node_id

        if request.HasField("small_community_features_enabled"):
            cluster.small_community_features_enabled = request.small_community_features_enabled.value

        session.flush()

        return community_to_pb(session, cluster.parent_node, context)

    def ListEventCommunityInviteRequests(
        self, request: editor_pb2.ListEventCommunityInviteRequestsReq, context: CouchersContext, session: Session
    ) -> editor_pb2.ListEventCommunityInviteRequestsRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        next_request_id = int(request.page_token) if request.page_token else 0
        requests = (
            session.execute(
                select(EventCommunityInviteRequest)
                .where(EventCommunityInviteRequest.approved.is_(None))
                .where(EventCommunityInviteRequest.id >= next_request_id)
                .order_by(EventCommunityInviteRequest.id)
                .limit(page_size + 1)
            )
            .scalars()
            .all()
        )

        def _request_to_pb(request: EventCommunityInviteRequest) -> editor_pb2.EventCommunityInviteRequest:
            users_to_notify, node_id = get_users_to_notify_for_new_event(session, request.occurrence)
            return editor_pb2.EventCommunityInviteRequest(
                event_community_invite_request_id=request.id,
                user_id=request.user_id,
                event_url=urls.event_link(occurrence_id=request.occurrence.id, slug=request.occurrence.event.slug),
                approx_users_to_notify=len(users_to_notify),
                community_id=node_id,
            )

        return editor_pb2.ListEventCommunityInviteRequestsRes(
            requests=[_request_to_pb(request) for request in requests[:page_size]],
            next_page_token=str(requests[-1].id) if len(requests) > page_size else None,
        )

    def ListDecidedEventCommunityInviteRequests(
        self, request: editor_pb2.ListDecidedEventCommunityInviteRequestsReq, context: CouchersContext, session: Session
    ) -> editor_pb2.ListDecidedEventCommunityInviteRequestsRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)

        query = (
            select(EventCommunityInviteRequest)
            .where(EventCommunityInviteRequest.decided.is_not(None))
            .order_by(EventCommunityInviteRequest.decided.desc(), EventCommunityInviteRequest.id.desc())
            .limit(page_size + 1)
        )

        if request.HasField("approved"):
            query = query.where(EventCommunityInviteRequest.approved == request.approved.value)

        if request.page_token:
            decided, request_id = dt_id_from_page_token(request.page_token)
            query = query.where(
                tuple_(EventCommunityInviteRequest.decided, EventCommunityInviteRequest.id) <= (decided, request_id)
            )

        requests = session.execute(query).scalars().all()

        return editor_pb2.ListDecidedEventCommunityInviteRequestsRes(
            requests=[
                editor_pb2.DecidedEventCommunityInviteRequest(
                    event_community_invite_request_id=req.id,
                    user_id=req.user_id,
                    event_url=urls.event_link(occurrence_id=req.occurrence.id, slug=req.occurrence.event.slug),
                    community_id=req.occurrence.event.parent_node_id,
                    created=Timestamp_from_datetime(req.created),
                    decided=Timestamp_from_datetime(not_none(req.decided)),
                    decided_by_user_id=not_none(req.decided_by_user_id),
                    approved=not_none(req.approved),
                )
                for req in requests[:page_size]
            ],
            next_page_token=dt_id_to_page_token(not_none(requests[page_size].decided), requests[page_size].id)
            if len(requests) > page_size
            else None,
        )

    def DecideEventCommunityInviteRequest(
        self, request: editor_pb2.DecideEventCommunityInviteRequestReq, context: CouchersContext, session: Session
    ) -> editor_pb2.DecideEventCommunityInviteRequestRes:
        req = session.execute(
            select(EventCommunityInviteRequest).where(
                EventCommunityInviteRequest.id == request.event_community_invite_request_id
            )
        ).scalar_one_or_none()

        if not req:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:event_community_invite_not_found")

        if req.decided:
            context.abort_with_error_code(
                grpc.StatusCode.FAILED_PRECONDITION, "admin:event_community_invite_already_decided"
            )

        decided = now()
        req.decided = decided
        req.decided_by_user_id = context.user_id
        req.approved = request.approve

        # deny other reqs for the same event
        if request.approve:
            session.execute(
                update(EventCommunityInviteRequest)
                .where(EventCommunityInviteRequest.occurrence_id == req.occurrence_id)
                .where(EventCommunityInviteRequest.decided.is_(None))
                .values(decided=decided, decided_by_user_id=context.user_id, approved=False)
            )

        session.flush()

        if request.approve:
            queue_job(
                session,
                job=generate_event_create_notifications,
                payload=jobs_pb2.GenerateEventCreateNotificationsPayload(
                    inviting_user_id=req.user_id,
                    occurrence_id=req.occurrence_id,
                    approved=True,
                ),
            )

        return editor_pb2.DecideEventCommunityInviteRequestRes()

    def GetEventCommunityInfo(
        self, request: editor_pb2.GetEventCommunityInfoReq, context: CouchersContext, session: Session
    ) -> editor_pb2.EventCommunityInfo:
        occurrence = _get_event_occurrence(session, request.event_id, context)
        return event_community_info_to_pb(session, occurrence, context)

    def MoveEventToCommunity(
        self, request: editor_pb2.MoveEventToCommunityReq, context: CouchersContext, session: Session
    ) -> editor_pb2.EventCommunityInfo:
        occurrence = _get_event_occurrence(session, request.event_id, context)

        if request.WhichOneof("new_parent_community") == "community_id":
            node = session.execute(select(Node).where(Node.id == request.community_id)).scalar_one_or_none()
        elif request.WhichOneof("new_parent_community") == "smallest_local_community":
            node = get_parent_node_at_location(session, occurrence.geom)
        else:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:event_move_target_must_be_specified")

        if not node:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "community_not_found")

        # assign the relationship, not the id, or we read a stale parent_node below
        occurrence.event.parent_node = node
        session.flush()

        return event_community_info_to_pb(session, occurrence, context)

    def SendBlogPostNotification(
        self, request: editor_pb2.SendBlogPostNotificationReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        if len(request.title) > 50:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:blog_title_too_long")
        if len(request.blurb) > 100:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:blog_blurb_too_long")
        queue_job(
            session,
            job=generate_new_blog_post_notifications,
            payload=jobs_pb2.GenerateNewBlogPostNotificationsPayload(
                url=request.url,
                title=request.title,
                blurb=request.blurb,
            ),
        )
        return empty_pb2.Empty()

    def SendPatronFeatureNotification(
        self, request: editor_pb2.SendPatronFeatureNotificationReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        feature_name = request.feature_name.strip()
        description = request.description.strip()
        url = request.url.strip()
        push_summary = request.push_summary.strip()
        if not feature_name or len(feature_name) > 50:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:patron_feature_name_invalid")
        if not description or len(description) > 1000:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:patron_feature_description_invalid")
        if not push_summary or len(push_summary) > 100:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:patron_feature_push_summary_invalid")
        if not url.startswith("https://"):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:patron_feature_url_invalid")
        queue_job(
            session,
            job=generate_patron_feature_notifications,
            payload=jobs_pb2.GeneratePatronFeatureNotificationsPayload(
                feature_name=feature_name,
                description=description,
                url=url,
                test_user_ids=request.test_user_ids,
                push_summary=push_summary,
            ),
        )
        return empty_pb2.Empty()

    def SendYearRecapNotification(
        self, request: editor_pb2.SendYearRecapNotificationReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        queue_job(
            session,
            job=generate_year_recap_notifications,
            payload=jobs_pb2.GenerateYearRecapNotificationsPayload(year=recap_year()),
        )
        return empty_pb2.Empty()

    def SaveYearRecaps(
        self, request: editor_pb2.SaveYearRecapsReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        rows = []
        for saved in request.recaps:
            rows.append(
                {
                    "user_id": saved.user_id,
                    "year": request.year,
                    "computed": now(),
                    "version": request.version,
                    "data": saved.recap.SerializeToString(),
                }
            )
        if rows:
            insert = pg_insert(YearRecapSnapshot).values(rows)
            session.execute(
                insert.on_conflict_do_update(
                    index_elements=[YearRecapSnapshot.user_id, YearRecapSnapshot.year],
                    set_={column: insert.excluded[column] for column in ("computed", "version", "data")},
                )
            )
        return empty_pb2.Empty()

    def MakeUserVolunteer(
        self, request: editor_pb2.MakeUserVolunteerReq, context: CouchersContext, session: Session
    ) -> editor_pb2.Volunteer:
        # Check if user exists
        if not session.execute(select(exists().where(User.id == request.user_id))).scalar():
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "user_not_found")

        # Check if user is already a volunteer
        if session.execute(select(exists().where(Volunteer.user_id == request.user_id))).scalar():
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:user_already_volunteer")

        # Parse started_volunteering date
        started_volunteering = None
        if request.started_volunteering:
            started_volunteering = parse_date(request.started_volunteering)
            if not started_volunteering:
                context.abort_with_error_code(
                    grpc.StatusCode.INVALID_ARGUMENT, "admin:invalid_started_volunteering_date"
                )

        # Create a volunteer record
        volunteer = Volunteer(
            user_id=request.user_id,
            role=request.role,
            show_on_team_page=not request.hide_on_team_page,
        )
        if started_volunteering:
            volunteer.started_volunteering = started_volunteering
        session.add(volunteer)
        session.flush()

        return volunteer_to_pb(session, volunteer)

    def UpdateVolunteer(
        self, request: editor_pb2.UpdateVolunteerReq, context: CouchersContext, session: Session
    ) -> editor_pb2.Volunteer:
        # Check if volunteer exists
        volunteer = session.execute(select(Volunteer).where(Volunteer.user_id == request.user_id)).scalar_one_or_none()
        if not volunteer:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:volunteer_not_found")

        # Update role if provided
        if request.HasField("role"):
            volunteer.role = request.role.value

        # Update sort_key if provided
        if request.HasField("sort_key"):
            volunteer.sort_key = request.sort_key.value

        # Update started_volunteering if provided
        if request.HasField("started_volunteering"):
            started_volunteering = parse_date(request.started_volunteering.value)
            if not started_volunteering:
                context.abort_with_error_code(
                    grpc.StatusCode.INVALID_ARGUMENT, "admin:invalid_started_volunteering_date"
                )
            volunteer.started_volunteering = started_volunteering

        # Reinstate (clear stopped_volunteering) or update stopped_volunteering
        if request.reinstate_volunteer and request.HasField("stopped_volunteering"):
            context.abort_with_error_code(
                grpc.StatusCode.INVALID_ARGUMENT, "admin:cannot_reinstate_and_set_stopped_date"
            )
        if request.reinstate_volunteer:
            volunteer.stopped_volunteering = None
        elif request.HasField("stopped_volunteering"):
            stopped_volunteering = parse_date(request.stopped_volunteering.value)
            if not stopped_volunteering:
                context.abort_with_error_code(
                    grpc.StatusCode.INVALID_ARGUMENT, "admin:invalid_stopped_volunteering_date"
                )
            volunteer.stopped_volunteering = stopped_volunteering

        # Update show_on_team_page if provided
        if request.HasField("show_on_team_page"):
            volunteer.show_on_team_page = request.show_on_team_page.value

        session.flush()

        return volunteer_to_pb(session, volunteer)

    def ListVolunteers(
        self, request: editor_pb2.ListVolunteersReq, context: CouchersContext, session: Session
    ) -> editor_pb2.ListVolunteersRes:
        # Query volunteers
        query = select(Volunteer).join(LiteUser, LiteUser.id == Volunteer.user_id).where(LiteUser.is_visible)

        # Filter based on include_past flag
        if not request.include_past:
            query = query.where(Volunteer.stopped_volunteering.is_(None))

        # Order by same criteria as public API
        query = query.order_by(
            Volunteer.sort_key.asc().nulls_last(),
            Volunteer.stopped_volunteering.desc().nulls_first(),
            Volunteer.started_volunteering.asc(),
        )

        volunteers = session.execute(query).scalars().all()

        return editor_pb2.ListVolunteersRes(
            volunteers=[volunteer_to_pb(session, volunteer) for volunteer in volunteers]
        )

    def ListPostcards(
        self, request: editor_pb2.ListPostcardsReq, context: CouchersContext, session: Session
    ) -> editor_pb2.ListPostcardsRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        next_id = int(request.page_token) if request.page_token else None

        query = (
            select(PostalVerificationAttempt, User)
            .join(User, User.id == PostalVerificationAttempt.user_id)
            .order_by(PostalVerificationAttempt.id.desc())
            .limit(page_size + 1)
        )
        if next_id is not None:
            query = query.where(PostalVerificationAttempt.id <= next_id)

        results = session.execute(query).all()

        def _attempt_to_pb(attempt: PostalVerificationAttempt, user: User) -> editor_pb2.PostcardInfo:
            return editor_pb2.PostcardInfo(
                postal_verification_attempt_id=attempt.id,
                user_id=attempt.user_id,
                username=user.username,
                name=user.name,
                status=postalverificationstatus2pb.get(
                    attempt.status, postal_verification_pb2.POSTAL_VERIFICATION_STATUS_UNKNOWN
                ),
                address=postal_verification_pb2.PostalAddress(
                    recipient_name=attempt.recipient_name,
                    address_line_1=attempt.address_line_1,
                    address_line_2=attempt.address_line_2,
                    city=attempt.city,
                    state=attempt.state,
                    postal_code=attempt.postal_code,
                    country_code=attempt.country_code,
                ),
                created=Timestamp_from_datetime(attempt.created),
                postcard_sent_at=Timestamp_from_datetime(attempt.postcard_sent_at)
                if attempt.postcard_sent_at
                else None,
                verified_at=Timestamp_from_datetime(attempt.verified_at) if attempt.verified_at else None,
            )

        return editor_pb2.ListPostcardsRes(
            postcards=[_attempt_to_pb(attempt, user) for attempt, user in results[:page_size]],
            next_page_token=str(results[-1][0].id) if len(results) > page_size else None,
        )

    def DownloadPostcardPdf(
        self, request: editor_pb2.DownloadPostcardPdfReq, context: CouchersContext, session: Session
    ) -> editor_pb2.DownloadPostcardPdfRes:
        attempt = session.execute(
            select(PostalVerificationAttempt).where(
                PostalVerificationAttempt.id == request.postal_verification_attempt_id
            )
        ).scalar_one_or_none()

        if not attempt:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "postal_verification_attempt_not_found")

        if not attempt.mypostcard_job_id:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:postcard_not_sent")

        pdf_data = download_pdf(attempt.mypostcard_job_id)
        return editor_pb2.DownloadPostcardPdfRes(pdf=pdf_data)

    def LookupUsersForDebug(
        self, request: editor_pb2.LookupUsersForDebugReq, context: CouchersContext, session: Session
    ) -> editor_pb2.LookupUsersForDebugRes:
        sofa_prefix = strip_text(request.sofa_prefix)
        if len(sofa_prefix) != 12:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:invalid_sofa_prefix")

        users = session.execute(
            select(User.id, User.banned_at, User.deleted_at, User.shadowed_at)
            .where(
                User.id.in_(
                    select(UserActivity.user_id).where(UserActivity.sofa.startswith(sofa_prefix, autoescape=True))
                )
            )
            .order_by(User.id)
        ).all()

        return editor_pb2.LookupUsersForDebugRes(
            users=[
                editor_pb2.LookupUser(
                    user_id=user_id,
                    banned=banned_at is not None,
                    deleted=deleted_at is not None,
                    shadowed=shadowed_at is not None,
                )
                for user_id, banned_at, deleted_at, shadowed_at in users
            ]
        )

    def ListCommunityIssues(
        self, request: editor_pb2.ListCommunityIssuesReq, context: CouchersContext, session: Session
    ) -> editor_pb2.ListCommunityIssuesRes:
        last_run = session.execute(
            select(CommunityCheckRun).order_by(CommunityCheckRun.id.desc()).limit(1)
        ).scalar_one_or_none()
        open_issues = (
            session.execute(select(CommunityIssue).where(CommunityIssue.resolved.is_(None)).order_by(CommunityIssue.id))
            .scalars()
            .all()
        )
        resolved_issues = (
            session.execute(
                select(CommunityIssue)
                .where(CommunityIssue.resolved > to_aware_datetime(request.resolved_since))
                .order_by(CommunityIssue.resolved.desc())
            )
            .scalars()
            .all()
            if request.HasField("resolved_since")
            else []
        )
        return editor_pb2.ListCommunityIssuesRes(
            last_run=editor_pb2.CommunityCheckRun(
                time=Timestamp_from_datetime(last_run.time),
                open_issues=last_run.open_issues,
                active_users=last_run.active_users,
                active_users_outside_localities=last_run.active_users_outside_localities,
            )
            if last_run
            else None,
            open_issues=community_issues_to_pb(session, open_issues),
            resolved_issues=community_issues_to_pb(session, resolved_issues),
        )

    def RunCommunityChecks(
        self, request: empty_pb2.Empty, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        queue_job(session, job=check_communities, payload=empty_pb2.Empty())
        return empty_pb2.Empty()
