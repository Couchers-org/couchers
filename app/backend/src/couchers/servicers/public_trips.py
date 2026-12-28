import logging
from datetime import date, timedelta

import grpc
from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.orm import Session, selectinload

from couchers.constants import HOST_REQUEST_DUPLICATE_WINDOW_HOURS, PUBLIC_TRIP_DESCRIPTION_MIN_LENGTH_UTF16
from couchers.context import CouchersContext
from couchers.crypto import decrypt_page_token, encrypt_page_token
from couchers.db import can_moderate_node
from couchers.event_log import log_event
from couchers.helpers.completed_profile import has_completed_profile
from couchers.models import Cluster, ClusterSubscription, Conversation, ModerationObjectType, Node, User
from couchers.models.host_requests import HostRequest, HostRequestStatus
from couchers.models.public_trips import PublicTrip, PublicTripStatus
from couchers.moderation.utils import create_moderation
from couchers.proto import public_trips_pb2, public_trips_pb2_grpc
from couchers.servicers.api import user_model_to_pb
from couchers.servicers.requests import (
    check_host_request_rate_limit,
    check_request_text,
    check_stay_dates,
    create_host_request,
)
from couchers.sql import to_bool, where_moderated_content_visible, where_users_column_visible
from couchers.utils import (
    Timestamp_from_datetime,
    date_id_from_page_token,
    date_id_to_page_token,
    date_to_api,
    now,
    parse_date,
    strip_text,
    today_in_timezone,
    utf16_length,
)

logger = logging.getLogger(__name__)

MAX_PAGINATION_LENGTH = 25
PUBLIC_TRIP_DESCRIPTION_MAX_LENGTH = 10_000

publictripstatus2api = {
    PublicTripStatus.searching_for_host: public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
    PublicTripStatus.closed: public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED,
}

publictripstatus2sql = {
    public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST: PublicTripStatus.searching_for_host,
    public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED: PublicTripStatus.closed,
}


def _check_description(description: str, context: CouchersContext) -> str:
    description = strip_text(description)
    if not description:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "missing_public_trip_description")
    if utf16_length(description) < PUBLIC_TRIP_DESCRIPTION_MIN_LENGTH_UTF16:
        context.abort_with_error_code(
            grpc.StatusCode.INVALID_ARGUMENT,
            "public_trip_description_too_short",
            substitutions={"count": PUBLIC_TRIP_DESCRIPTION_MIN_LENGTH_UTF16},
        )
    if len(description) > PUBLIC_TRIP_DESCRIPTION_MAX_LENGTH:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_description_too_long")
    return description


def _has_overlapping_public_trip(
    session: Session,
    user_id: int,
    node_id: int,
    from_date: date,
    to_date: date,
    exclude_trip_id: int | None = None,
) -> bool:
    query = (
        select(PublicTrip.id)
        .where(PublicTrip.user_id == user_id)
        .where(PublicTrip.node_id == node_id)
        .where(PublicTrip.status == PublicTripStatus.searching_for_host)
        .where(PublicTrip.to_date > from_date)
        .where(PublicTrip.from_date < to_date)
    )
    if exclude_trip_id is not None:
        query = query.where(PublicTrip.id != exclude_trip_id)
    return session.execute(select(query.exists())).scalar_one()


def _same_gender_filter(context: CouchersContext) -> ColumnElement[bool]:
    # Show the trip if same_gender_only is off or the viewer's gender matches the poster's gender.
    # Moderator bypass is handled by callers via can_moderate_node before applying this filter.
    # Uses scalar subqueries rather than extra joins since where_users_column_visible
    # already joins User on PublicTrip.user_id.
    viewer_gender = select(User.gender).where(User.id == context.user_id).scalar_subquery()
    poster_gender = select(User.gender).where(User.id == PublicTrip.user_id).scalar_subquery()
    return or_(~PublicTrip.same_gender_only, poster_gender == viewer_gender)


# Offers the host withdrew or the traveller declined, so they don't count as the host's current offer
_ENDED_OFFER_STATUSES = (HostRequestStatus.cancelled, HostRequestStatus.declined)


def public_trip_to_pb(
    public_trip: PublicTrip, session: Session, context: CouchersContext
) -> public_trips_pb2.PublicTrip:
    pb = public_trips_pb2.PublicTrip(
        trip_id=public_trip.id,
        user=user_model_to_pb(public_trip.user, session, context),
        community_id=public_trip.node_id,
        community_slug=public_trip.node.official_cluster.slug,
        community_name=public_trip.node.official_cluster.name,
        from_date=date_to_api(public_trip.from_date),
        to_date=date_to_api(public_trip.to_date),
        timezone=public_trip.timezone,
        description=public_trip.description,
        status=publictripstatus2api[public_trip.status],
        created=Timestamp_from_datetime(public_trip.created),
        same_gender_only=public_trip.same_gender_only,
    )
    if public_trip.user_id == context.user_id:
        offers = (
            select(func.count())
            .select_from(HostRequest)
            .where(HostRequest.public_trip_id == public_trip.id)
            .where(HostRequest.status != HostRequestStatus.cancelled)
        )
        offers = where_users_column_visible(offers, context, HostRequest.initiator_user_id)
        offers = where_moderated_content_visible(offers, context, HostRequest, is_list_operation=True)
        pb.offers_count = session.execute(offers).scalar_one()
    else:
        # The viewer's latest current offer on this trip (if any), so the client can
        # show an "already offered" state and link to the thread.
        pb.viewer_host_request_id = (
            session.execute(
                select(HostRequest.conversation_id)
                .where(HostRequest.public_trip_id == public_trip.id)
                .where(HostRequest.initiator_user_id == context.user_id)
                .where(HostRequest.status.not_in(_ENDED_OFFER_STATUSES))
                .order_by(HostRequest.conversation_id.desc())
                .limit(1)
            ).scalar_one_or_none()
            or 0
        )
    return pb


class PublicTrips(public_trips_pb2_grpc.PublicTripsServicer):
    def CreatePublicTrip(
        self, request: public_trips_pb2.CreatePublicTripReq, context: CouchersContext, session: Session
    ) -> public_trips_pb2.PublicTrip:
        if not context.get_boolean_value("public_trips_enabled", False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "public_trips_disabled")

        # patrons get early access to posting; everyone can already view and offer to host
        if not context.get_boolean_value("public_trips_posting_enabled", False):
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "public_trips_posting_not_open")

        user = session.execute(select(User).where(User.id == context.user_id)).scalar_one()
        if not has_completed_profile(session, user):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "incomplete_profile_create_public_trip")

        node = session.execute(select(Node).where(Node.id == request.community_id)).scalar_one_or_none()
        if not node:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "community_not_found")

        if not node.official_cluster.small_community_features_enabled:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "public_trips_not_enabled")

        from_date = parse_date(request.from_date)
        to_date = parse_date(request.to_date)

        if not from_date or not to_date:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_date")

        today = today_in_timezone(node.timezone)

        if from_date < today:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_arrival_before_today")

        if from_date >= to_date:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_departure_not_after_arrival")

        if from_date - today > timedelta(days=365):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_arrival_after_one_year")

        if to_date - from_date > timedelta(days=365):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_longer_than_one_year")

        description = _check_description(request.description, context)

        if _has_overlapping_public_trip(session, context.user_id, node.id, from_date, to_date):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "overlapping_public_trip_exists")

        public_trip: PublicTrip | None = None

        def create_object(moderation_state_id: int) -> int:
            nonlocal public_trip
            public_trip = PublicTrip(
                user_id=context.user_id,
                node_id=node.id,
                from_date=from_date,
                to_date=to_date,
                description=description,
                same_gender_only=request.same_gender_only,
                moderation_state_id=moderation_state_id,
            )
            session.add(public_trip)
            session.flush()
            return public_trip.id

        create_moderation(
            session=session,
            object_type=ModerationObjectType.public_trip,
            object_id=create_object,
            creator_user_id=context.user_id,
        )
        assert public_trip is not None

        log_event(
            context,
            session,
            "public_trip.created",
            {
                "public_trip_id": public_trip.id,
                "node_id": node.id,
                "from_date": str(from_date),
                "to_date": str(to_date),
                "nights": (to_date - from_date).days,
            },
        )

        return public_trip_to_pb(public_trip, session, context)

    def GetPublicTrip(
        self, request: public_trips_pb2.GetPublicTripReq, context: CouchersContext, session: Session
    ) -> public_trips_pb2.PublicTrip:
        if not context.get_boolean_value("public_trips_enabled", False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "public_trips_disabled")

        trip_node_id = session.execute(
            select(PublicTrip.node_id).where(PublicTrip.id == request.trip_id)
        ).scalar_one_or_none()
        viewer_is_moderator = trip_node_id is not None and can_moderate_node(session, context.user_id, trip_node_id)

        statement = (
            where_moderated_content_visible(
                where_users_column_visible(select(PublicTrip), context, PublicTrip.user_id),
                context,
                PublicTrip,
                is_list_operation=False,
            )
            .where(PublicTrip.id == request.trip_id)
            .options(selectinload(PublicTrip.node, Node.official_cluster))
        )
        if not viewer_is_moderator:
            statement = statement.where(_same_gender_filter(context))
        public_trip = session.execute(statement).scalar_one_or_none()

        if not public_trip:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "public_trip_not_found")

        return public_trip_to_pb(public_trip, session, context)

    def ListPublicTrips(
        self, request: public_trips_pb2.ListPublicTripsReq, context: CouchersContext, session: Session
    ) -> public_trips_pb2.ListPublicTripsRes:
        if not context.get_boolean_value("public_trips_enabled", False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "public_trips_disabled")

        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        next_page_id = int(decrypt_page_token(request.page_token)) if request.page_token else 0

        node = session.execute(select(Node).where(Node.id == request.community_id)).scalar_one_or_none()
        if not node:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "community_not_found")

        viewer_is_moderator = can_moderate_node(session, context.user_id, node.id)

        statement = (
            where_moderated_content_visible(
                where_users_column_visible(select(PublicTrip), context, PublicTrip.user_id),
                context,
                PublicTrip,
                is_list_operation=True,
            )
            .where(PublicTrip.node_id == node.id)
            .where(PublicTrip.status == PublicTripStatus.searching_for_host)
            .where(PublicTrip.end_time >= func.now())
            .where(or_(PublicTrip.id <= next_page_id, to_bool(next_page_id == 0)))
            .order_by(PublicTrip.id.desc())
            .limit(page_size + 1)
            .options(selectinload(PublicTrip.node, Node.official_cluster))
        )
        if not viewer_is_moderator:
            statement = statement.where(_same_gender_filter(context))
        public_trips = session.execute(statement).scalars().all()

        return public_trips_pb2.ListPublicTripsRes(
            public_trips=[public_trip_to_pb(trip, session, context) for trip in public_trips[:page_size]],
            next_page_token=encrypt_page_token(str(public_trips[-1].id)) if len(public_trips) > page_size else None,
        )

    def ListPublicTripsByUser(
        self, request: public_trips_pb2.ListPublicTripsByUserReq, context: CouchersContext, session: Session
    ) -> public_trips_pb2.ListPublicTripsByUserRes:
        if not context.get_boolean_value("public_trips_enabled", False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "public_trips_disabled")

        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        cursor = date_id_from_page_token(request.page_token) if request.page_token else None
        ascending = request.ascending
        is_self = request.user_id == context.user_id

        statement = where_moderated_content_visible(
            where_users_column_visible(select(PublicTrip), context, PublicTrip.user_id),
            context,
            PublicTrip,
            is_list_operation=True,
        ).where(PublicTrip.user_id == request.user_id)

        if not request.include_past:
            statement = statement.where(PublicTrip.end_time >= func.now())

        if not is_self:
            # Check moderation against each distinct node the user has active trips in.
            active_node_ids = (
                session.execute(
                    select(PublicTrip.node_id)
                    .where(PublicTrip.user_id == request.user_id)
                    .where(PublicTrip.status == PublicTripStatus.searching_for_host)
                    .where(PublicTrip.end_time >= func.now())
                    .distinct()
                )
                .scalars()
                .all()
            )
            viewer_is_moderator = any(can_moderate_node(session, context.user_id, nid) for nid in active_node_ids)

            statement = statement.where(PublicTrip.status == PublicTripStatus.searching_for_host)
            if not viewer_is_moderator:
                statement = statement.where(_same_gender_filter(context))
        elif request.statuses_in:
            statuses = [publictripstatus2sql[s] for s in request.statuses_in if s in publictripstatus2sql]
            if statuses:
                statement = statement.where(PublicTrip.status.in_(statuses))

        # Cursor-based pagination using (from_date, id) composite key
        if cursor is not None:
            cursor_date, cursor_id = cursor
            if ascending:
                statement = statement.where(
                    or_(
                        PublicTrip.from_date > cursor_date,
                        and_(PublicTrip.from_date == cursor_date, PublicTrip.id > cursor_id),
                    )
                )
            else:
                statement = statement.where(
                    or_(
                        PublicTrip.from_date < cursor_date,
                        and_(PublicTrip.from_date == cursor_date, PublicTrip.id < cursor_id),
                    )
                )
        if ascending:
            statement = statement.order_by(PublicTrip.from_date.asc(), PublicTrip.id.asc())
        else:
            statement = statement.order_by(PublicTrip.from_date.desc(), PublicTrip.id.desc())

        statement = statement.limit(page_size + 1).options(selectinload(PublicTrip.node, Node.official_cluster))
        public_trips = session.execute(statement).scalars().all()

        next_page_token = None
        if len(public_trips) > page_size:
            last = public_trips[page_size - 1]
            next_page_token = date_id_to_page_token(last.from_date, last.id)

        return public_trips_pb2.ListPublicTripsByUserRes(
            public_trips=[public_trip_to_pb(trip, session, context) for trip in public_trips[:page_size]],
            next_page_token=next_page_token,
        )

    def ListMyCommunitiesPublicTrips(
        self, request: public_trips_pb2.ListMyCommunitiesPublicTripsReq, context: CouchersContext, session: Session
    ) -> public_trips_pb2.ListMyCommunitiesPublicTripsRes:
        if not context.get_boolean_value("public_trips_enabled", False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "public_trips_disabled")

        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        cursor = date_id_from_page_token(request.page_token) if request.page_token else None

        # @TODO(NA):Should we make same-gender ones visible to opposite gender moderators? For now, we don't
        statement = (
            where_moderated_content_visible(
                where_users_column_visible(select(PublicTrip), context, PublicTrip.user_id),
                context,
                PublicTrip,
                is_list_operation=True,
            )
            .join(Cluster, Cluster.parent_node_id == PublicTrip.node_id)
            .join(ClusterSubscription, ClusterSubscription.cluster_id == Cluster.id)
            .where(Cluster.is_official_cluster)
            .where(ClusterSubscription.user_id == context.user_id)
            .where(PublicTrip.user_id != context.user_id)
            .where(PublicTrip.status == PublicTripStatus.searching_for_host)
            .where(PublicTrip.end_time >= func.now())
            .where(_same_gender_filter(context))
        )

        # Cursor-based pagination using (from_date, id) composite key, soonest first
        if cursor is not None:
            cursor_date, cursor_id = cursor
            statement = statement.where(
                or_(
                    PublicTrip.from_date > cursor_date,
                    and_(PublicTrip.from_date == cursor_date, PublicTrip.id > cursor_id),
                )
            )
        statement = statement.order_by(PublicTrip.from_date.asc(), PublicTrip.id.asc())

        statement = statement.limit(page_size + 1).options(selectinload(PublicTrip.node, Node.official_cluster))
        public_trips = session.execute(statement).scalars().all()

        next_page_token = None
        if len(public_trips) > page_size:
            last = public_trips[page_size - 1]
            next_page_token = date_id_to_page_token(last.from_date, last.id)

        return public_trips_pb2.ListMyCommunitiesPublicTripsRes(
            public_trips=[public_trip_to_pb(trip, session, context) for trip in public_trips[:page_size]],
            next_page_token=next_page_token,
        )

    def UpdatePublicTrip(
        self, request: public_trips_pb2.UpdatePublicTripReq, context: CouchersContext, session: Session
    ) -> public_trips_pb2.PublicTrip:
        if not context.get_boolean_value("public_trips_enabled", False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "public_trips_disabled")

        public_trip = session.execute(select(PublicTrip).where(PublicTrip.id == request.trip_id)).scalar_one_or_none()

        if not public_trip or public_trip.user_id != context.user_id:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "public_trip_not_found")

        editing_content = (
            request.HasField("from_date") or request.HasField("to_date") or request.HasField("description")
        )

        if editing_content:
            today_local = today_in_timezone(public_trip.timezone)

            if public_trip.to_date < today_local:
                context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "public_trip_in_past")

            new_from_date = public_trip.from_date
            new_to_date = public_trip.to_date

            if request.HasField("from_date"):
                parsed = parse_date(request.from_date)
                if not parsed:
                    context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_date")
                new_from_date = parsed

            if request.HasField("to_date"):
                parsed = parse_date(request.to_date)
                if not parsed:
                    context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_date")
                new_to_date = parsed

            # a trip that's already started keeps its arrival date, but it can't be moved into the past
            if new_from_date != public_trip.from_date and new_from_date < today_local:
                context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_arrival_before_today")

            # a started trip can be shortened, but not end in the past (closing it is how to end it early)
            if new_to_date < today_local:
                context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_departure_before_today")

            if new_from_date >= new_to_date:
                context.abort_with_error_code(
                    grpc.StatusCode.INVALID_ARGUMENT, "public_trip_departure_not_after_arrival"
                )

            if new_from_date - today_local > timedelta(days=365):
                context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_arrival_after_one_year")

            if new_to_date - new_from_date > timedelta(days=365):
                context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_longer_than_one_year")

            if request.HasField("description"):
                public_trip.description = _check_description(request.description, context)

            public_trip.from_date = new_from_date
            public_trip.to_date = new_to_date

        if request.HasField("same_gender_only"):
            public_trip.same_gender_only = request.same_gender_only

        if request.HasField("status"):
            new_status = publictripstatus2sql.get(request.status)
            if new_status == PublicTripStatus.searching_for_host:
                # Reopening is only allowed if the trip hasn't started yet, matching creation logic.
                today_local = today_in_timezone(public_trip.timezone)
                if public_trip.from_date < today_local:
                    context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "public_trip_in_past")
                if public_trip.from_date >= public_trip.to_date:
                    context.abort_with_error_code(
                        grpc.StatusCode.INVALID_ARGUMENT, "public_trip_departure_not_after_arrival"
                    )
            elif new_status != PublicTripStatus.closed:
                context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_public_trip_status")
            public_trip.status = new_status

        if public_trip.status == PublicTripStatus.searching_for_host and (
            request.HasField("from_date") or request.HasField("to_date") or request.HasField("status")
        ):
            if _has_overlapping_public_trip(
                session,
                context.user_id,
                public_trip.node_id,
                public_trip.from_date,
                public_trip.to_date,
                exclude_trip_id=public_trip.id,
            ):
                context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "overlapping_public_trip_exists")

        log_event(
            context,
            session,
            "public_trip.updated",
            {
                "public_trip_id": public_trip.id,
                "from_date": str(public_trip.from_date),
                "to_date": str(public_trip.to_date),
                "status": public_trip.status.name,
            },
        )

        return public_trip_to_pb(public_trip, session, context)

    def OfferToHost(
        self, request: public_trips_pb2.OfferToHostReq, context: CouchersContext, session: Session
    ) -> public_trips_pb2.OfferToHostRes:
        if not context.get_boolean_value("public_trips_enabled", False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "public_trips_disabled")

        user = session.execute(select(User).where(User.id == context.user_id)).scalar_one()
        if not has_completed_profile(session, user):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "incomplete_profile_offer_to_host")

        public_trip = session.execute(
            where_moderated_content_visible(
                where_users_column_visible(select(PublicTrip), context, PublicTrip.user_id),
                context,
                PublicTrip,
                is_list_operation=False,
            ).where(PublicTrip.id == request.trip_id)
        ).scalar_one_or_none()
        if not public_trip:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "public_trip_not_found")

        if public_trip.user_id == context.user_id:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "cant_offer_to_host_own_trip")

        if public_trip.status != PublicTripStatus.searching_for_host:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "public_trip_not_active")

        traveler = public_trip.user

        from_date, to_date = check_stay_dates(request.from_date, request.to_date, user.timezone, context)
        text = check_request_text(request.text, is_public_trip_offer=True, context=context)
        check_host_request_rate_limit(session, context)

        # The host can offer a shorter stay than the trip, but not a longer one
        if from_date < public_trip.from_date or to_date > public_trip.to_date:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "public_trip_dates_out_of_range")

        if public_trip.same_gender_only and user.gender != traveler.gender:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "public_trip_same_gender_only")

        # Like host requests, a host can make several offers; this only stops a resend or double tap
        recent_offer = session.execute(
            select(HostRequest.conversation_id)
            .join(Conversation, HostRequest.conversation_id == Conversation.id)
            .where(HostRequest.public_trip_id == public_trip.id)
            .where(HostRequest.initiator_user_id == context.user_id)
            .where(HostRequest.status.not_in(_ENDED_OFFER_STATUSES))
            .where(Conversation.created >= now() - timedelta(hours=HOST_REQUEST_DUPLICATE_WINDOW_HOURS))
            .where(HostRequest.from_date < to_date)
            .where(HostRequest.to_date > from_date)
            .limit(1)
        ).scalar_one_or_none()
        if recent_offer is not None:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "duplicate_public_trip_offer")

        host_request = create_host_request(
            session,
            context,
            surfer_user=traveler,
            host_user=user,
            from_date=from_date,
            to_date=to_date,
            text=text,
            public_trip_id=public_trip.id,
        )

        return public_trips_pb2.OfferToHostRes(host_request_id=host_request.conversation_id)
