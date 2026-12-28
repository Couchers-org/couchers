import logging
from collections.abc import Sequence
from datetime import date, datetime, timedelta
from typing import Any, cast
from zoneinfo import ZoneInfo

import grpc
from geoalchemy2 import WKBElement
from google.protobuf import empty_pb2
from psycopg.types.range import TimestamptzRange
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session, aliased
from sqlalchemy.sql import and_, func, or_, tuple_, update

from couchers.constants import EVENT_RECURRENCE_MAX_DURATION
from couchers.context import CouchersContext, make_notification_user_context
from couchers.db import can_moderate_node, get_parent_node_at_location, session_scope
from couchers.email.calendar_events import create_event_ics_calendar
from couchers.event_log import log_event
from couchers.helpers.completed_profile import has_completed_profile
from couchers.jobs.enqueue import queue_job
from couchers.models import (
    AttendeeStatus,
    Cluster,
    ClusterSubscription,
    Event,
    EventCommunityInviteRequest,
    EventOccurrence,
    EventOccurrenceAttendee,
    EventOrganizer,
    EventRecurrence,
    EventSubscription,
    ModerationObjectType,
    Node,
    NodeType,
    Thread,
    Upload,
    User,
)
from couchers.models.notifications import NotificationTopicAction
from couchers.models.static import TimezoneArea
from couchers.moderation.utils import create_moderation
from couchers.notifications.notify import PendingNotification, notify, notify_many
from couchers.proto import events_pb2, events_pb2_grpc, notification_data_pb2
from couchers.proto.google.api import httpbody_pb2
from couchers.proto.internal import jobs_pb2
from couchers.sentry import report_message
from couchers.servicers.api import user_model_to_pb
from couchers.servicers.blocking import is_not_visible
from couchers.servicers.threads import thread_to_pb
from couchers.sql import (
    users_visible,
    users_visible_to_each_other,
    where_moderated_content_visible,
    where_users_column_visible,
)
from couchers.tasks import send_event_community_invite_request_email
from couchers.utils import (
    Timestamp_from_datetime,
    create_coordinate,
    date_to_api,
    datetime_to_iso8601_local,
    dt_id_from_page_token,
    dt_id_to_page_token,
    not_none,
    now,
    parse_date,
    strip_text,
)

logger = logging.getLogger(__name__)

attendancestate2sql = {
    events_pb2.AttendanceState.ATTENDANCE_STATE_NOT_GOING: None,
    events_pb2.AttendanceState.ATTENDANCE_STATE_GOING: AttendeeStatus.going,
}

attendancestate2api = {
    None: events_pb2.AttendanceState.ATTENDANCE_STATE_NOT_GOING,
    AttendeeStatus.going: events_pb2.AttendanceState.ATTENDANCE_STATE_GOING,
}

MAX_PAGINATION_LENGTH = 25


def _is_event_owner(event: Event, user_id: int) -> bool:
    """
    Checks whether the user can act as an owner of the event
    """
    if event.owner_user:
        return event.owner_user_id == user_id
    # otherwise owned by a cluster
    return not_none(event.owner_cluster).admins.where(User.id == user_id).one_or_none() is not None


def _is_event_organizer(event: Event, user_id: int) -> bool:
    """
    Checks whether the user is as an organizer of the event
    """
    return event.organizers.where(EventOrganizer.user_id == user_id).one_or_none() is not None


def _community_invite_requested(session: Session, occurrence: EventOccurrence, user_id: int) -> bool:

    # Returns True if the given user has already requested a community invite
    # for this event occurrence, or if one has already been approved.
    return (
        session.execute(
            select(EventCommunityInviteRequest.id)
            .where(EventCommunityInviteRequest.occurrence_id == occurrence.id)
            .where(EventCommunityInviteRequest.user_id == user_id)
            .limit(1)
        ).scalar_one_or_none()
        is not None
    )


def _can_moderate_event(session: Session, event: Event, user_id: int) -> bool:
    # if the event is owned by a cluster, then any moderator of that cluster can moderate this event
    if event.owner_cluster is not None and can_moderate_node(session, user_id, event.owner_cluster.parent_node_id):
        return True

    # finally check if the user can moderate the parent node of the cluster
    return can_moderate_node(session, user_id, event.parent_node_id)


def _can_edit_event(session: Session, event: Event, user_id: int) -> bool:
    return (
        _is_event_owner(event, user_id)
        or _is_event_organizer(event, user_id)
        or _can_moderate_event(session, event, user_id)
    )


def event_to_pb(session: Session, occurrence: EventOccurrence, context: CouchersContext) -> events_pb2.Event:
    event = occurrence.event

    next_occurrence = (
        event.occurrences.where(EventOccurrence.end_time >= now())
        .order_by(EventOccurrence.end_time.asc())
        .limit(1)
        .one_or_none()
    )

    owner_community_id = None
    owner_group_id = None
    if event.owner_cluster:
        if event.owner_cluster.is_official_cluster:
            owner_community_id = event.owner_cluster.parent_node_id
        else:
            owner_group_id = event.owner_cluster.id

    attendance = occurrence.attendances.where(EventOccurrenceAttendee.user_id == context.user_id).one_or_none()
    attendance_state = attendance.attendee_status if attendance else None

    can_moderate = _can_moderate_event(session, event, context.user_id)
    can_edit = _can_edit_event(session, event, context.user_id)
    community_invite_requested = (
        _community_invite_requested(session, occurrence, context.user_id) if can_edit else False
    )

    going_count = session.execute(
        where_users_column_visible(
            select(func.count())
            .select_from(EventOccurrenceAttendee)
            .where(EventOccurrenceAttendee.occurrence_id == occurrence.id)
            .where(EventOccurrenceAttendee.attendee_status == AttendeeStatus.going),
            context,
            EventOccurrenceAttendee.user_id,
        )
    ).scalar_one()
    organizer_count = session.execute(
        where_users_column_visible(
            select(func.count()).select_from(EventOrganizer).where(EventOrganizer.event_id == event.id),
            context,
            EventOrganizer.user_id,
        )
    ).scalar_one()
    subscriber_count = session.execute(
        where_users_column_visible(
            select(func.count()).select_from(EventSubscription).where(EventSubscription.event_id == event.id),
            context,
            EventSubscription.user_id,
        )
    ).scalar_one()

    return events_pb2.Event(
        event_id=occurrence.id,
        is_next=False if not next_occurrence else occurrence.id == next_occurrence.id,
        is_cancelled=occurrence.is_cancelled,
        is_deleted=occurrence.is_deleted,
        title=event.title,
        slug=event.slug,
        content=occurrence.content,
        photo_url=occurrence.photo.full_url if occurrence.photo else None,
        photo_key=occurrence.photo_key or "",
        location=events_pb2.EventLocation(
            lat=occurrence.coordinates[0], lng=occurrence.coordinates[1], address=occurrence.address
        ),
        created=Timestamp_from_datetime(occurrence.created),
        last_edited=Timestamp_from_datetime(occurrence.last_edited),
        creator_user_id=occurrence.creator_user_id,
        start_time=Timestamp_from_datetime(occurrence.start_time),
        end_time=Timestamp_from_datetime(occurrence.end_time),
        timezone=occurrence.timezone,
        attendance_state=attendancestate2api[attendance_state],
        organizer=event.organizers.where(EventOrganizer.user_id == context.user_id).one_or_none() is not None,
        subscriber=event.subscribers.where(EventSubscription.user_id == context.user_id).one_or_none() is not None,
        going_count=going_count,
        organizer_count=organizer_count,
        subscriber_count=subscriber_count,
        owner_user_id=event.owner_user_id,
        owner_community_id=owner_community_id,
        owner_group_id=owner_group_id,
        thread=thread_to_pb(session, context, occurrence.thread_id),
        can_edit=can_edit,
        can_moderate=can_moderate,
        community_invite_requested=community_invite_requested,
        recurrence=_recurrence_to_pb(event.recurrence) if event.recurrence else None,
    )


def _recurrence_to_pb(recurrence: EventRecurrence) -> events_pb2.EventRecurrence:
    return events_pb2.EventRecurrence(
        weekly=events_pb2.WeeklyEventRecurrence(
            # isoweekday() numbering matches the DayOfWeek enum
            day_of_week=cast(events_pb2.DayOfWeek.ValueType, recurrence.dtstart_date.isoweekday()),
            weekly_interval=recurrence.rrule_interval,
        ),
        ends_on_date=date_to_api(recurrence.ends_on_date),
    )


def _get_event_and_occurrence_query(
    occurrence_id: int,
    include_deleted: bool,
    context: CouchersContext | None = None,
) -> Select[Event, EventOccurrence]:
    query = (
        select(Event, EventOccurrence)
        .where(EventOccurrence.id == occurrence_id)
        .where(EventOccurrence.event_id == Event.id)
    )

    if not include_deleted:
        query = query.where(~EventOccurrence.is_deleted)

    if context is not None:
        query = where_moderated_content_visible(query, context, EventOccurrence, is_list_operation=False)

    return query


def _get_event_and_occurrence_one(
    session: Session, occurrence_id: int, include_deleted: bool = False
) -> tuple[Event, EventOccurrence]:
    """For background jobs only - no visibility filtering."""
    event, occurrence = session.execute(_get_event_and_occurrence_query(occurrence_id, include_deleted)).one()
    return event, occurrence


def _get_event_and_occurrence_one_or_none(
    session: Session, occurrence_id: int, context: CouchersContext, include_deleted: bool = False
) -> tuple[Event, EventOccurrence] | None:
    result = session.execute(
        _get_event_and_occurrence_query(occurrence_id, include_deleted, context=context)
    ).one_or_none()
    if not result:
        return None
    event, occurrence = result
    return event, occurrence


def _check_location(location: events_pb2.EventLocation | None, context: CouchersContext) -> tuple[WKBElement, str]:
    # As protobuf parses a missing value as 0.0, this is not a permitted event coordinate value
    if not location or not location.address:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "missing_event_address_or_location")
    if location.lat == 0 and location.lng == 0:
        # No events allowed on Null Island
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_coordinate")

    geom = create_coordinate(location.lat, location.lng)
    return (geom, location.address)


def _check_photo_key(photo_key: str, context: CouchersContext, session: Session) -> str | None:
    """Checks that the photo exists, if any. Returns the photo key, or None for an empty key (no photo)."""
    if not photo_key:
        return None
    if not session.execute(select(Upload).where(Upload.key == photo_key)).scalar_one_or_none():
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "photo_not_found")
    return photo_key


def _check_timezone_at(geom: WKBElement, context: CouchersContext, session: Session) -> ZoneInfo:
    timezone_id = session.execute(
        select(TimezoneArea.tzid).where(func.ST_Contains(TimezoneArea.geom, func.ST_PointOnSurface(geom))).limit(1)
    ).scalar_one_or_none()
    if not timezone_id:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "event_timezone_not_found")

    return ZoneInfo(timezone_id)


def _check_iso8601_local_datetime(value: str, timezone: ZoneInfo, context: CouchersContext) -> datetime:
    if not value:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "missing_event_start_end_datetime")

    try:
        naive_datetime = datetime.fromisoformat(value)
    except ValueError:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_event_start_end_datetime")

    if naive_datetime.tzinfo is not None:
        # Expected a local datetime, otherwise we have two sources of timezones.
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_event_start_end_datetime")

    return naive_datetime.replace(tzinfo=timezone).replace(second=0, microsecond=0)


def _update_datetime(
    new_iso8601_local: str | None,
    new_timezone: ZoneInfo,
    old_datetime: datetime,
    old_timezone: ZoneInfo,
    context: CouchersContext,
) -> datetime:
    if new_iso8601_local is None and new_timezone != old_timezone:
        # Local time wasn't updated, but the timezone changed so the effective datetime/timestamp may have changed.
        new_iso8601_local = datetime_to_iso8601_local(old_datetime.astimezone(old_timezone))
    if new_iso8601_local is None:
        return old_datetime  # No change
    # New effective datetime/timestamp
    return _check_iso8601_local_datetime(new_iso8601_local, new_timezone, context)


def _check_occurrence_time_validity(start_time: datetime, end_time: datetime, context: CouchersContext) -> None:
    if start_time < now():
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "event_in_past")
    if end_time < start_time:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "event_ends_before_starts")
    if end_time - start_time > timedelta(days=7):
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "event_too_long")
    if start_time - now() > timedelta(days=365):
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "event_too_far_in_future")


def _check_recurrence(
    recurrence: events_pb2.CreateEventRecurrence, start_datetime: datetime, context: CouchersContext
) -> tuple[int, date]:
    """Returns the rrule_interval and ends_on_date of a new recurrence."""
    if not context.get_boolean_value("recurring_event_creation_enabled", default=False):
        context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "recurring_event_creation_disabled")

    # Only weekly and biweekly recurrences are supported for now, see EventRecurrence
    if recurrence.WhichOneof("rule") != "weekly_interval" or recurrence.weekly_interval not in (1, 2):
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_event_recurrence_rule")

    ends_on_date = parse_date(recurrence.ends_on_date)
    if not ends_on_date:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_event_recurrence_end_date")
    # start_datetime is local to the event's timezone, like ends_on_date
    if ends_on_date < start_datetime.date():
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "event_recurrence_ends_before_starts")
    if ends_on_date > start_datetime.date() + EVENT_RECURRENCE_MAX_DURATION:
        ends_on_date = start_datetime.date() + EVENT_RECURRENCE_MAX_DURATION

    return recurrence.weekly_interval, ends_on_date


def _create_recurrence(session: Session, occurrence: EventOccurrence, rrule_interval: int, ends_on_date: date) -> None:
    """Makes the occurrence's event recur, using the occurrence as the template and first date."""
    timezone = ZoneInfo(occurrence.timezone)
    start_datetime = occurrence.start_time.astimezone(timezone)
    end_datetime = occurrence.end_time.astimezone(timezone)
    session.add(
        EventRecurrence(
            event_id=occurrence.event_id,
            content=occurrence.content,
            photo_key=occurrence.photo_key,
            geom=occurrence.geom,
            address=occurrence.address,
            timezone=occurrence.timezone,
            dtstart_date=start_datetime.date(),
            start_time=start_datetime.time(),
            day_delta=(end_datetime.date() - start_datetime.date()).days,
            end_time=end_datetime.time(),
            rrule_interval=rrule_interval,
            # The first occurrence is already scheduled
            last_scheduled_date=start_datetime.date(),
            ends_on_date=ends_on_date,
        )
    )


def apply_occurrence_pagination(query: Select[EventOccurrence], page_token: str, past: bool) -> Select[EventOccurrence]:
    """
    Restricts to upcoming (not yet ended) or past occurrences, orders by start time (with id as
    tiebreaker), and seeks to the (start_time, id) cursor from the page token, if given.
    """
    if not past:
        query = query.where(EventOccurrence.end_time > now()).order_by(
            EventOccurrence.start_time.asc(), EventOccurrence.id.asc()
        )
        if page_token:
            start_time, occurrence_id = dt_id_from_page_token(page_token)
            query = query.where(tuple_(EventOccurrence.start_time, EventOccurrence.id) >= (start_time, occurrence_id))
    else:
        query = query.where(EventOccurrence.end_time < now()).order_by(
            EventOccurrence.start_time.desc(), EventOccurrence.id.desc()
        )
        if page_token:
            start_time, occurrence_id = dt_id_from_page_token(page_token)
            query = query.where(tuple_(EventOccurrence.start_time, EventOccurrence.id) <= (start_time, occurrence_id))
    return query


def occurrences_next_page_token(occurrences: Sequence[EventOccurrence], page_size: int) -> str | None:
    if len(occurrences) <= page_size:
        return None
    next_occurrence = occurrences[page_size]
    return dt_id_to_page_token(next_occurrence.start_time, next_occurrence.id)


def is_community_too_large_for_event_notifications(node: Node) -> bool:
    return node.node_type.value <= NodeType.region.value


def get_users_to_notify_for_new_event(
    session: Session, occurrence: EventOccurrence, node: Node | None = None
) -> tuple[list[User], int | None]:
    """
    Returns the users to notify, as well as the community id that is being notified (None if based on geo search)

    Defaults to the event's current parent community.
    """
    node = node or occurrence.event.parent_node
    # people already attending or organizing the event don't need an invite to it
    not_already_involved = User.id.not_in(
        select(EventOccurrenceAttendee.user_id)
        .where(EventOccurrenceAttendee.occurrence_id == occurrence.id)
        .union(select(EventOrganizer.user_id).where(EventOrganizer.event_id == occurrence.event_id))
    )

    cluster = node.official_cluster
    creator = aliased(User)
    if is_community_too_large_for_event_notifications(node):
        logger.info(f"Community {node.id} is a {node.node_type} and too big for email notifications.")
        return [], node.id
    elif occurrence.creator_user in cluster.admins or cluster.is_leaf:
        members = (
            session.execute(
                select(User)
                .join(ClusterSubscription, ClusterSubscription.user_id == User.id)
                .join_from(User, creator, creator.id == occurrence.creator_user_id)
                .where(ClusterSubscription.cluster_id == cluster.id)
                .where(users_visible_to_each_other(self_user=User, other_user=creator))
                .where(not_already_involved)
            )
            .scalars()
            .all()
        )
        return list(members), node.id
    else:
        max_radius = 20000  # m
        users = (
            session.execute(
                select(User)
                .join(ClusterSubscription, ClusterSubscription.user_id == User.id)
                .join_from(User, creator, creator.id == occurrence.creator_user_id)
                .where(users_visible_to_each_other(self_user=User, other_user=creator))
                .where(ClusterSubscription.cluster_id == cluster.id)
                .where(func.ST_DWithin(User.geom, occurrence.geom, max_radius / 111111))
                .where(not_already_involved)
            )
            .scalars()
            .all()
        )
        return cast(tuple[list[User], int | None], (users, None))


def generate_event_create_notifications(payload: jobs_pb2.GenerateEventCreateNotificationsPayload) -> None:
    """
    Background job to generated/fan out event notifications
    """
    # Import here to avoid circular dependency
    from couchers.servicers.communities import community_to_pb  # noqa: PLC0415

    logger.info(f"Fanning out notifications for event occurrence id = {payload.occurrence_id}")

    notifications = []
    with session_scope() as session:
        event, occurrence = _get_event_and_occurrence_one(session, occurrence_id=payload.occurrence_id)

        users, node_id = get_users_to_notify_for_new_event(session, occurrence)

        inviting_user = session.execute(select(User).where(User.id == payload.inviting_user_id)).scalar_one_or_none()

        if not inviting_user:
            report_message(f"Inviting user {payload.inviting_user_id} is gone while trying to send event notification?")
            return

        for user in users:
            context = make_notification_user_context(user_id=user.id)
            topic_action = (
                NotificationTopicAction.event__create_approved
                if payload.approved
                else NotificationTopicAction.event__create_any
            )
            notifications.append(
                PendingNotification(
                    user_id=user.id,
                    topic_action=topic_action,
                    key=str(payload.occurrence_id),
                    data=notification_data_pb2.EventCreate(
                        event=event_to_pb(session, occurrence, context),
                        inviting_user=user_model_to_pb(inviting_user, session, context),
                        nearby=True if node_id is None else None,
                        in_community=community_to_pb(session, event.parent_node, context)
                        if node_id is not None
                        else None,
                    ),
                    moderation_state_id=occurrence.moderation_state_id,
                )
            )

    with session_scope() as session:
        notify_many(session, notifications)


def generate_event_update_notifications(payload: jobs_pb2.GenerateEventUpdateNotificationsPayload) -> None:
    notifications = []
    with session_scope() as session:
        event, occurrence = _get_event_and_occurrence_one(session, occurrence_id=payload.occurrence_id)

        updating_user = session.execute(select(User).where(User.id == payload.updating_user_id)).scalar_one()

        subscribed_user_ids = [user.id for user in event.subscribers]
        attending_user_ids = [user.user_id for user in occurrence.attendances]

        for user_id in set(subscribed_user_ids + attending_user_ids) - {updating_user.id}:
            if is_not_visible(session, user_id, updating_user.id):
                continue
            context = make_notification_user_context(user_id=user_id)
            notifications.append(
                PendingNotification(
                    user_id=user_id,
                    topic_action=NotificationTopicAction.event__update,
                    key=str(payload.occurrence_id),
                    data=notification_data_pb2.EventUpdate(
                        event=event_to_pb(session, occurrence, context),
                        updating_user=user_model_to_pb(updating_user, session, context),
                        updated_enum_items=(
                            notification_data_pb2.EventUpdateItem.ValueType(value)
                            for value in payload.updated_enum_items
                        ),
                    ),
                    moderation_state_id=occurrence.moderation_state_id,
                )
            )

    with session_scope() as session:
        notify_many(session, notifications)


def generate_event_cancel_notifications(payload: jobs_pb2.GenerateEventCancelNotificationsPayload) -> None:
    notifications = []
    with session_scope() as session:
        event, occurrence = _get_event_and_occurrence_one(session, occurrence_id=payload.occurrence_id)

        cancelling_user = session.execute(select(User).where(User.id == payload.cancelling_user_id)).scalar_one()

        subscribed_user_ids = [user.id for user in event.subscribers]
        attending_user_ids = [user.user_id for user in occurrence.attendances]

        for user_id in set(subscribed_user_ids + attending_user_ids) - {cancelling_user.id}:
            if is_not_visible(session, user_id, cancelling_user.id):
                continue
            context = make_notification_user_context(user_id=user_id)
            notifications.append(
                PendingNotification(
                    user_id=user_id,
                    topic_action=NotificationTopicAction.event__cancel,
                    key=str(payload.occurrence_id),
                    data=notification_data_pb2.EventCancel(
                        event=event_to_pb(session, occurrence, context),
                        cancelling_user=user_model_to_pb(cancelling_user, session, context),
                    ),
                    moderation_state_id=occurrence.moderation_state_id,
                )
            )

    with session_scope() as session:
        notify_many(session, notifications)


def generate_event_delete_notifications(payload: jobs_pb2.GenerateEventDeleteNotificationsPayload) -> None:
    notifications = []
    with session_scope() as session:
        event, occurrence = _get_event_and_occurrence_one(
            session, occurrence_id=payload.occurrence_id, include_deleted=True
        )

        subscribed_user_ids = [user.id for user in event.subscribers]
        attending_user_ids = [user.user_id for user in occurrence.attendances]

        for user_id in set(subscribed_user_ids + attending_user_ids):
            context = make_notification_user_context(user_id=user_id)
            notifications.append(
                PendingNotification(
                    user_id=user_id,
                    topic_action=NotificationTopicAction.event__delete,
                    key=str(payload.occurrence_id),
                    data=notification_data_pb2.EventDelete(
                        event=event_to_pb(session, occurrence, context),
                    ),
                    moderation_state_id=occurrence.moderation_state_id,
                )
            )

    with session_scope() as session:
        notify_many(session, notifications)


class Events(events_pb2_grpc.EventsServicer):
    def CreateEvent(
        self, request: events_pb2.CreateEventReq, context: CouchersContext, session: Session
    ) -> events_pb2.Event:
        title = strip_text(request.title)
        content = strip_text(request.content)
        user = session.execute(select(User).where(User.id == context.user_id)).scalar_one()
        if not has_completed_profile(session, user):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "incomplete_profile_create_event")
        if not title:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "missing_event_title")
        if not content:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "missing_event_content")

        geom, address = _check_location(request.location if request.HasField("location") else None, context)
        timezone = _check_timezone_at(geom, context, session)
        start_datetime = _check_iso8601_local_datetime(request.start_datetime_iso8601_local, timezone, context)
        end_datetime = _check_iso8601_local_datetime(request.end_datetime_iso8601_local, timezone, context)
        _check_occurrence_time_validity(start_datetime, end_datetime, context)
        recurrence = (
            _check_recurrence(request.recurrence, start_datetime, context) if request.HasField("recurrence") else None
        )

        if request.parent_community_id:
            parent_node = session.execute(
                select(Node).where(Node.id == request.parent_community_id)
            ).scalar_one_or_none()

            if not parent_node or not parent_node.official_cluster.small_community_features_enabled:
                context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "events_not_enabled")
        else:
            # parent community computed from geom
            parent_node = get_parent_node_at_location(session, not_none(geom))

        if not parent_node:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "community_not_found")

        photo_key = _check_photo_key(request.photo_key, context, session)

        event = Event(
            title=title,
            parent_node_id=parent_node.id,
            owner_user_id=context.user_id,
            creator_user_id=context.user_id,
        )
        session.add(event)
        session.flush()

        thread = Thread()
        session.add(thread)
        session.flush()

        occurrence: EventOccurrence | None = None

        def create_occurrence(moderation_state_id: int) -> int:
            nonlocal occurrence
            occurrence = EventOccurrence(
                event_id=event.id,
                content=content,
                geom=geom,
                address=address,
                timezone=timezone.key,
                photo_key=photo_key,
                during=TimestamptzRange(start_datetime, end_datetime),
                creator_user_id=context.user_id,
                moderation_state_id=moderation_state_id,
                thread_id=thread.id,
            )
            session.add(occurrence)
            session.flush()
            return occurrence.id

        create_moderation(
            session=session,
            object_type=ModerationObjectType.event_occurrence,
            object_id=create_occurrence,
            creator_user_id=context.user_id,
        )

        assert occurrence is not None

        if recurrence is not None:
            rrule_interval, ends_on_date = recurrence
            _create_recurrence(session, occurrence, rrule_interval, ends_on_date)

        session.add(
            EventOrganizer(
                user_id=context.user_id,
                event_id=event.id,
            )
        )

        session.add(
            EventSubscription(
                user_id=context.user_id,
                event_id=event.id,
            )
        )

        session.add(
            EventOccurrenceAttendee(
                user_id=context.user_id,
                occurrence_id=occurrence.id,
                attendee_status=AttendeeStatus.going,
            )
        )

        session.commit()

        log_event(
            context,
            session,
            "event.created",
            {
                "event_id": event.id,
                "occurrence_id": occurrence.id,
                "parent_community_id": parent_node.id,
                "parent_community_name": parent_node.official_cluster.name,
                "recurring": recurrence is not None,
            },
        )

        if has_completed_profile(session, user):
            queue_job(
                session,
                job=generate_event_create_notifications,
                payload=jobs_pb2.GenerateEventCreateNotificationsPayload(
                    inviting_user_id=user.id,
                    occurrence_id=occurrence.id,
                    approved=False,
                ),
            )

        return event_to_pb(session, occurrence, context)

    def ScheduleEvent(
        self, request: events_pb2.ScheduleEventReq, context: CouchersContext, session: Session
    ) -> events_pb2.Event:
        content = strip_text(request.content)
        if not content:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "missing_event_content")

        geom, address = _check_location(request.location if request.HasField("location") else None, context)
        timezone = _check_timezone_at(geom, context, session)
        start_datetime = _check_iso8601_local_datetime(request.start_datetime_iso8601_local, timezone, context)
        end_datetime = _check_iso8601_local_datetime(request.end_datetime_iso8601_local, timezone, context)
        _check_occurrence_time_validity(start_datetime, end_datetime, context)

        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        event, occurrence = res

        if not _can_edit_event(session, event, context.user_id):
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_edit_permission_denied")

        if occurrence.is_cancelled:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_cant_update_cancelled_event")

        photo_key = _check_photo_key(request.photo_key, context, session)

        during = TimestamptzRange(start_datetime, end_datetime)

        # && is the overlap operator for ranges
        if (
            session.execute(
                select(EventOccurrence.id)
                .where(EventOccurrence.event_id == event.id)
                .where(EventOccurrence.during.op("&&")(during))
                .limit(1)
            )
            .scalars()
            .one_or_none()
            is not None
        ):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_overlap")

        thread = Thread()
        session.add(thread)
        session.flush()

        new_occurrence: EventOccurrence | None = None

        def create_occurrence(moderation_state_id: int) -> int:
            nonlocal new_occurrence
            new_occurrence = EventOccurrence(
                event_id=event.id,
                content=content,
                geom=geom,
                address=address,
                timezone=timezone.key,
                photo_key=photo_key,
                during=during,
                creator_user_id=context.user_id,
                moderation_state_id=moderation_state_id,
                thread_id=thread.id,
            )
            session.add(new_occurrence)
            session.flush()
            return new_occurrence.id

        create_moderation(
            session=session,
            object_type=ModerationObjectType.event_occurrence,
            object_id=create_occurrence,
            creator_user_id=context.user_id,
        )

        assert new_occurrence is not None

        session.add(
            EventOccurrenceAttendee(
                user_id=context.user_id,
                occurrence_id=new_occurrence.id,
                attendee_status=AttendeeStatus.going,
            )
        )

        session.flush()

        # TODO: notify

        return event_to_pb(session, new_occurrence, context)

    def UpdateEvent(
        self, request: events_pb2.UpdateEventReq, context: CouchersContext, session: Session
    ) -> events_pb2.Event:
        user = session.execute(select(User).where(User.id == context.user_id)).scalar_one()
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        event, occurrence = res

        if not _can_edit_event(session, event, context.user_id):
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_edit_permission_denied")

        # the things that were updated and need to be notified about
        notify_updated: list[notification_data_pb2.EventUpdateItem.ValueType] = []

        if occurrence.is_cancelled:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_cant_update_cancelled_event")

        occurrence_update: dict[str, Any] = {"last_edited": now()}

        if request.HasField("title"):
            notify_updated.append(notification_data_pb2.EventUpdateItem.EVENT_UPDATE_ITEM_TITLE)
            event.title = strip_text(request.title.value)

        if request.HasField("content"):
            notify_updated.append(notification_data_pb2.EventUpdateItem.EVENT_UPDATE_ITEM_CONTENT)
            occurrence_update["content"] = strip_text(request.content.value)

        if request.HasField("photo_key"):
            occurrence_update["photo_key"] = _check_photo_key(request.photo_key.value, context, session)

        old_timezone = ZoneInfo(occurrence.timezone)
        timezone: ZoneInfo = old_timezone
        if request.HasField("location"):
            notify_updated.append(notification_data_pb2.EventUpdateItem.EVENT_UPDATE_ITEM_LOCATION)
            geom, address = _check_location(request.location, context)
            timezone = _check_timezone_at(geom, context, session)
            occurrence_update["geom"] = geom
            occurrence_update["address"] = address
            occurrence_update["timezone"] = timezone.key

        if timezone != old_timezone and request.update_all_future:
            # Not implemented: We'd need to change and recheck the datetimes on all existing occurrences
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "event_cant_update_all_times")

        # Determine the new start/end datetimes, which may have changed explicitly or because of a timezone change
        start_datetime = _update_datetime(
            request.start_datetime_iso8601_local.value if request.HasField("start_datetime_iso8601_local") else None,
            timezone,
            old_datetime=occurrence.start_time,
            old_timezone=old_timezone,
            context=context,
        )
        if start_datetime != occurrence.start_time:
            notify_updated.append(notification_data_pb2.EventUpdateItem.EVENT_UPDATE_ITEM_START_TIME)

        end_datetime = _update_datetime(
            request.end_datetime_iso8601_local.value if request.HasField("end_datetime_iso8601_local") else None,
            timezone,
            old_datetime=occurrence.end_time,
            old_timezone=old_timezone,
            context=context,
        )
        if end_datetime != occurrence.end_time:
            notify_updated.append(notification_data_pb2.EventUpdateItem.EVENT_UPDATE_ITEM_END_TIME)

        if request.update_all_future and (
            start_datetime != occurrence.start_time or end_datetime != occurrence.end_time
        ):
            # Not implemented: every future occurrence would need its own times, rechecked against the others.
            # Writing this one range to all of them violates the exclusion constraint on (event_id, during).
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "event_cant_update_all_times")

        if start_datetime != occurrence.start_time or end_datetime != occurrence.end_time:
            _check_occurrence_time_validity(start_datetime, end_datetime, context)

            during = TimestamptzRange(start_datetime, end_datetime)

            # && is the overlap operator for ranges
            if (
                session.execute(
                    select(EventOccurrence.id)
                    .where(EventOccurrence.event_id == event.id)
                    .where(EventOccurrence.id != occurrence.id)
                    .where(EventOccurrence.during.op("&&")(during))
                    .limit(1)
                )
                .scalars()
                .one_or_none()
                is not None
            ):
                context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_overlap")

            occurrence_update["during"] = during

        # allow editing any event which hasn't ended more than 24 hours before now
        # when editing all future events, we edit all which have not yet ended

        cutoff_time = now() - timedelta(hours=24)
        if request.update_all_future:
            if event.recurrence and not request.stop_recurrence:
                # Occurrences scheduled in the future are based on the recurrence template, so update it too.
                # Times can't change here (see above).
                for key in ("content", "photo_key", "geom", "address", "timezone"):
                    if key in occurrence_update:
                        setattr(event.recurrence, key, occurrence_update[key])
            session.execute(
                update(EventOccurrence)
                .where(EventOccurrence.event_id == event.id)
                .where(~EventOccurrence.is_deleted)
                .where(EventOccurrence.end_time >= cutoff_time)
                .where(EventOccurrence.start_time >= occurrence.start_time)
                .values(occurrence_update)
                .execution_options(synchronize_session=False)
            )
        else:
            if occurrence.end_time < cutoff_time:
                context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_update_old_event")
            session.execute(
                update(EventOccurrence)
                .where(EventOccurrence.end_time >= cutoff_time)
                .where(EventOccurrence.id == occurrence.id)
                .values(occurrence_update)
                .execution_options(synchronize_session=False)
            )

        if request.stop_recurrence and event.recurrence:
            session.delete(event.recurrence)
            session.flush()
            # The relationship isn't updated by the delete
            session.expire(event, ["recurrence"])
            log_event(context, session, "event.recurrence_stopped", {"event_id": event.id})

        session.flush()

        if notify_updated:
            items_str = ",".join(notification_data_pb2.EventUpdateItem.Name(item) for item in notify_updated)
            if request.should_notify:
                logger.info(f"Items {items_str} updated in event {event.id=}, notifying")

                queue_job(
                    session,
                    job=generate_event_update_notifications,
                    payload=jobs_pb2.GenerateEventUpdateNotificationsPayload(
                        updating_user_id=user.id,
                        occurrence_id=occurrence.id,
                        updated_enum_items=notify_updated,
                    ),
                )
            else:
                logger.info(f"Items {items_str} updated in event {event.id=}, but skipping notifications")

        # since we have synchronize_session=False, we have to refresh the object
        session.refresh(occurrence)

        return event_to_pb(session, occurrence, context)

    def GetEvent(self, request: events_pb2.GetEventReq, context: CouchersContext, session: Session) -> events_pb2.Event:
        query = select(EventOccurrence).where(EventOccurrence.id == request.event_id).where(~EventOccurrence.is_deleted)
        query = where_moderated_content_visible(query, context, EventOccurrence, is_list_operation=False)
        occurrence = session.execute(query).scalar_one_or_none()

        if not occurrence:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        return event_to_pb(session, occurrence, context)

    def CancelEvent(
        self, request: events_pb2.CancelEventReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        event, occurrence = res

        if not _can_edit_event(session, event, context.user_id):
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_edit_permission_denied")

        if occurrence.end_time < now() - timedelta(hours=24):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_cancel_old_event")

        occurrence.is_cancelled = True

        log_event(context, session, "event.cancelled", {"event_id": event.id, "occurrence_id": occurrence.id})

        queue_job(
            session,
            job=generate_event_cancel_notifications,
            payload=jobs_pb2.GenerateEventCancelNotificationsPayload(
                cancelling_user_id=context.user_id,
                occurrence_id=occurrence.id,
            ),
        )

        return empty_pb2.Empty()

    def RequestCommunityInvite(
        self, request: events_pb2.RequestCommunityInviteReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        user = session.execute(select(User).where(User.id == context.user_id)).scalar_one()
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        event, occurrence = res

        if not _can_edit_event(session, event, context.user_id):
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_edit_permission_denied")

        if occurrence.is_cancelled:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_cant_update_cancelled_event")

        if occurrence.end_time < now() - timedelta(hours=24):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_update_old_event")

        this_user_reqs = [req for req in occurrence.community_invite_requests if req.user_id == context.user_id]
        if len(this_user_reqs) > 0:
            context.abort_with_error_code(
                grpc.StatusCode.FAILED_PRECONDITION, "event_community_invite_already_requested"
            )

        approved_reqs = [req for req in occurrence.community_invite_requests if req.approved]

        if len(approved_reqs) > 0:
            context.abort_with_error_code(
                grpc.StatusCode.FAILED_PRECONDITION, "event_community_invite_already_approved"
            )

        req = EventCommunityInviteRequest(
            occurrence_id=request.event_id,
            user_id=context.user_id,
        )
        session.add(req)
        session.flush()

        send_event_community_invite_request_email(session, req)

        return empty_pb2.Empty()

    def ListEventOccurrences(
        self, request: events_pb2.ListEventOccurrencesReq, context: CouchersContext, session: Session
    ) -> events_pb2.ListEventOccurrencesRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        initial_query = (
            select(EventOccurrence).where(EventOccurrence.id == request.event_id).where(~EventOccurrence.is_deleted)
        )
        initial_query = where_moderated_content_visible(
            initial_query, context, EventOccurrence, is_list_operation=False
        )
        occurrence = session.execute(initial_query).scalar_one_or_none()
        if not occurrence:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        query = (
            select(EventOccurrence)
            .where(EventOccurrence.event_id == occurrence.event_id)
            .where(~EventOccurrence.is_deleted)
        )
        query = where_moderated_content_visible(query, context, EventOccurrence, is_list_operation=True)

        if not request.include_cancelled:
            query = query.where(~EventOccurrence.is_cancelled)

        query = apply_occurrence_pagination(query, request.page_token, request.past)

        query = query.limit(page_size + 1)
        occurrences = session.execute(query).scalars().all()

        return events_pb2.ListEventOccurrencesRes(
            events=[event_to_pb(session, occurrence, context) for occurrence in occurrences[:page_size]],
            next_page_token=occurrences_next_page_token(occurrences, page_size),
        )

    def ListEventAttendees(
        self, request: events_pb2.ListEventAttendeesReq, context: CouchersContext, session: Session
    ) -> events_pb2.ListEventAttendeesRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        next_user_id = int(request.page_token) if request.page_token else 0
        occurrence = session.execute(
            where_moderated_content_visible(
                select(EventOccurrence)
                .where(EventOccurrence.id == request.event_id)
                .where(~EventOccurrence.is_deleted),
                context,
                EventOccurrence,
                is_list_operation=False,
            )
        ).scalar_one_or_none()
        if not occurrence:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")
        attendees = (
            session.execute(
                where_users_column_visible(
                    select(EventOccurrenceAttendee)
                    .where(EventOccurrenceAttendee.occurrence_id == occurrence.id)
                    .where(EventOccurrenceAttendee.user_id >= next_user_id)
                    .order_by(EventOccurrenceAttendee.user_id)
                    .limit(page_size + 1),
                    context,
                    EventOccurrenceAttendee.user_id,
                )
            )
            .scalars()
            .all()
        )
        return events_pb2.ListEventAttendeesRes(
            attendee_user_ids=[attendee.user_id for attendee in attendees[:page_size]],
            next_page_token=str(attendees[-1].user_id) if len(attendees) > page_size else None,
        )

    def ListEventSubscribers(
        self, request: events_pb2.ListEventSubscribersReq, context: CouchersContext, session: Session
    ) -> events_pb2.ListEventSubscribersRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        next_user_id = int(request.page_token) if request.page_token else 0
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")
        event, occurrence = res
        subscribers = (
            session.execute(
                where_users_column_visible(
                    select(EventSubscription)
                    .where(EventSubscription.event_id == event.id)
                    .where(EventSubscription.user_id >= next_user_id)
                    .order_by(EventSubscription.user_id)
                    .limit(page_size + 1),
                    context,
                    EventSubscription.user_id,
                )
            )
            .scalars()
            .all()
        )
        return events_pb2.ListEventSubscribersRes(
            subscriber_user_ids=[subscriber.user_id for subscriber in subscribers[:page_size]],
            next_page_token=str(subscribers[-1].user_id) if len(subscribers) > page_size else None,
        )

    def ListEventOrganizers(
        self, request: events_pb2.ListEventOrganizersReq, context: CouchersContext, session: Session
    ) -> events_pb2.ListEventOrganizersRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        next_user_id = int(request.page_token) if request.page_token else 0
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")
        event, occurrence = res
        organizers = (
            session.execute(
                where_users_column_visible(
                    select(EventOrganizer)
                    .where(EventOrganizer.event_id == event.id)
                    .where(EventOrganizer.user_id >= next_user_id)
                    .order_by(EventOrganizer.user_id)
                    .limit(page_size + 1),
                    context,
                    EventOrganizer.user_id,
                )
            )
            .scalars()
            .all()
        )
        return events_pb2.ListEventOrganizersRes(
            organizer_user_ids=[organizer.user_id for organizer in organizers[:page_size]],
            next_page_token=str(organizers[-1].user_id) if len(organizers) > page_size else None,
        )

    def TransferEvent(
        self, request: events_pb2.TransferEventReq, context: CouchersContext, session: Session
    ) -> events_pb2.Event:
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        event, occurrence = res

        if not _can_edit_event(session, event, context.user_id):
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_transfer_permission_denied")

        if occurrence.is_cancelled:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_cant_update_cancelled_event")

        if occurrence.end_time < now() - timedelta(hours=24):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_update_old_event")

        if request.WhichOneof("new_owner") == "new_owner_group_id":
            cluster = session.execute(
                select(Cluster).where(~Cluster.is_official_cluster).where(Cluster.id == request.new_owner_group_id)
            ).scalar_one_or_none()
        elif request.WhichOneof("new_owner") == "new_owner_community_id":
            cluster = session.execute(
                select(Cluster)
                .where(Cluster.parent_node_id == request.new_owner_community_id)
                .where(Cluster.is_official_cluster)
            ).scalar_one_or_none()
        else:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "group_or_community_not_found")

        if not cluster:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "group_or_community_not_found")

        event.owner_user = None
        event.owner_cluster = cluster

        session.commit()
        return event_to_pb(session, occurrence, context)

    def SetEventSubscription(
        self, request: events_pb2.SetEventSubscriptionReq, context: CouchersContext, session: Session
    ) -> events_pb2.Event:
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        event, occurrence = res

        if occurrence.is_cancelled:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_cant_update_cancelled_event")

        if occurrence.end_time < now() - timedelta(hours=24):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_update_old_event")

        current_subscription = session.execute(
            select(EventSubscription)
            .where(EventSubscription.user_id == context.user_id)
            .where(EventSubscription.event_id == event.id)
        ).scalar_one_or_none()

        # if not subscribed, subscribe
        if request.subscribe and not current_subscription:
            session.add(EventSubscription(user_id=context.user_id, event_id=event.id))

        # if subscribed but unsubbing, remove subscription
        if not request.subscribe and current_subscription:
            session.delete(current_subscription)

        session.flush()

        log_event(
            context,
            session,
            "event.subscription_set",
            {"event_id": event.id, "occurrence_id": occurrence.id, "subscribed": request.subscribe},
        )

        return event_to_pb(session, occurrence, context)

    def SetEventAttendance(
        self, request: events_pb2.SetEventAttendanceReq, context: CouchersContext, session: Session
    ) -> events_pb2.Event:
        occurrence = session.execute(
            where_moderated_content_visible(
                select(EventOccurrence)
                .where(EventOccurrence.id == request.event_id)
                .where(~EventOccurrence.is_deleted),
                context,
                EventOccurrence,
                is_list_operation=False,
            )
        ).scalar_one_or_none()

        if not occurrence:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        if occurrence.is_cancelled:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_cant_update_cancelled_event")

        if occurrence.end_time < now() - timedelta(hours=24):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_update_old_event")

        current_attendance = session.execute(
            select(EventOccurrenceAttendee)
            .where(EventOccurrenceAttendee.user_id == context.user_id)
            .where(EventOccurrenceAttendee.occurrence_id == occurrence.id)
        ).scalar_one_or_none()

        if request.attendance_state == events_pb2.ATTENDANCE_STATE_NOT_GOING:
            if current_attendance:
                session.delete(current_attendance)
            # if unset/not going, nothing to do!
        else:
            if current_attendance:
                current_attendance.attendee_status = attendancestate2sql[request.attendance_state]  # type: ignore[assignment]
            else:
                # create new
                attendance = EventOccurrenceAttendee(
                    user_id=context.user_id,
                    occurrence_id=occurrence.id,
                    attendee_status=not_none(attendancestate2sql[request.attendance_state]),
                )
                session.add(attendance)

        session.flush()

        log_event(
            context,
            session,
            "event.attendance_set",
            {"occurrence_id": occurrence.id, "attendance_state": request.attendance_state},
        )

        return event_to_pb(session, occurrence, context)

    def ListMyEvents(
        self, request: events_pb2.ListMyEventsReq, context: CouchersContext, session: Session
    ) -> events_pb2.ListMyEventsRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        # the page token is ignored when a page number is given
        page_token = request.page_token if not request.page_number else ""
        # the page number is the page number we are on
        page_number = request.page_number or 1
        # Calculate the offset for pagination
        offset = (page_number - 1) * page_size
        query = (
            select(EventOccurrence).join(Event, Event.id == EventOccurrence.event_id).where(~EventOccurrence.is_deleted)
        )
        query = where_moderated_content_visible(query, context, EventOccurrence, is_list_operation=True)

        include_all = not (request.subscribed or request.attending or request.organizing or request.my_communities)
        include_subscribed = request.subscribed or include_all
        include_organizing = request.organizing or include_all
        include_attending = request.attending or include_all
        include_my_communities = request.my_communities or include_all

        if include_attending and request.exclude_attending:
            context.abort_with_error_code(
                grpc.StatusCode.INVALID_ARGUMENT, "cannot_combine_attending_and_exclude_attending"
            )

        where_ = []

        if include_subscribed:
            query = query.outerjoin(
                EventSubscription,
                and_(EventSubscription.event_id == Event.id, EventSubscription.user_id == context.user_id),
            )
            where_.append(EventSubscription.user_id != None)
        if include_organizing:
            query = query.outerjoin(
                EventOrganizer, and_(EventOrganizer.event_id == Event.id, EventOrganizer.user_id == context.user_id)
            )
            where_.append(EventOrganizer.user_id != None)
        if include_attending or request.exclude_attending:
            query = query.outerjoin(
                EventOccurrenceAttendee,
                and_(
                    EventOccurrenceAttendee.occurrence_id == EventOccurrence.id,
                    EventOccurrenceAttendee.user_id == context.user_id,
                ),
            )
            if include_attending:
                where_.append(EventOccurrenceAttendee.user_id != None)
            elif request.exclude_attending:
                if not include_organizing:
                    query = query.outerjoin(
                        EventOrganizer,
                        and_(EventOrganizer.event_id == Event.id, EventOrganizer.user_id == context.user_id),
                    )
                query = query.where(EventOccurrenceAttendee.user_id == None, EventOrganizer.user_id == None)
        if include_my_communities:
            my_communities = (
                session.execute(
                    select(Node.id)
                    .join(Cluster, Cluster.parent_node_id == Node.id)
                    .join(ClusterSubscription, ClusterSubscription.cluster_id == Cluster.id)
                    .where(ClusterSubscription.user_id == context.user_id)
                    .where(Cluster.is_official_cluster)
                    .order_by(Node.id)
                    .limit(100000)
                )
                .scalars()
                .all()
            )
            where_.append(Event.parent_node_id.in_(my_communities))

        query = query.where(or_(*where_))

        if request.my_communities_exclude_global:
            query = query.join(Node, Node.id == Event.parent_node_id).where(Node.node_type > NodeType.macroregion)

        if not request.include_cancelled:
            query = query.where(~EventOccurrence.is_cancelled)

        query = apply_occurrence_pagination(query, page_token, request.past)
        # Count the total number of items for pagination
        total_items = session.execute(select(func.count()).select_from(query.subquery())).scalar()
        # Apply pagination by page number
        query = query.offset(offset).limit(page_size) if request.page_number else query.limit(page_size + 1)
        occurrences = session.execute(query).scalars().all()

        return events_pb2.ListMyEventsRes(
            events=[event_to_pb(session, occurrence, context) for occurrence in occurrences[:page_size]],
            next_page_token=occurrences_next_page_token(occurrences, page_size),
            total_items=total_items,
        )

    def ListAllEvents(
        self, request: events_pb2.ListAllEventsReq, context: CouchersContext, session: Session
    ) -> events_pb2.ListAllEventsRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)

        query = select(EventOccurrence).where(~EventOccurrence.is_deleted)
        query = where_moderated_content_visible(query, context, EventOccurrence, is_list_operation=True)

        if not request.include_cancelled:
            query = query.where(~EventOccurrence.is_cancelled)

        query = apply_occurrence_pagination(query, request.page_token, request.past)

        query = query.limit(page_size + 1)
        occurrences = session.execute(query).scalars().all()

        return events_pb2.ListAllEventsRes(
            events=[event_to_pb(session, occurrence, context) for occurrence in occurrences[:page_size]],
            next_page_token=occurrences_next_page_token(occurrences, page_size),
        )

    def InviteEventOrganizer(
        self, request: events_pb2.InviteEventOrganizerReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        user = session.execute(select(User).where(User.id == context.user_id)).scalar_one()
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        event, occurrence = res

        if not _can_edit_event(session, event, context.user_id):
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_edit_permission_denied")

        if occurrence.is_cancelled:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_cant_update_cancelled_event")

        if occurrence.end_time < now() - timedelta(hours=24):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_update_old_event")

        if not session.execute(
            select(User).where(users_visible(context)).where(User.id == request.user_id)
        ).scalar_one_or_none():
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "user_not_found")

        session.add(
            EventOrganizer(
                user_id=request.user_id,
                event_id=event.id,
            )
        )
        session.flush()

        other_user_context = make_notification_user_context(user_id=request.user_id)

        notify(
            session,
            user_id=request.user_id,
            topic_action=NotificationTopicAction.event__invite_organizer,
            key=str(event.id),
            data=notification_data_pb2.EventInviteOrganizer(
                event=event_to_pb(session, occurrence, other_user_context),
                inviting_user=user_model_to_pb(user, session, other_user_context),
            ),
            moderation_state_id=occurrence.moderation_state_id,
        )

        return empty_pb2.Empty()

    def RemoveEventOrganizer(
        self, request: events_pb2.RemoveEventOrganizerReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        event, occurrence = res

        if occurrence.is_cancelled:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "event_cant_update_cancelled_event")

        if occurrence.end_time < now() - timedelta(hours=24):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_update_old_event")

        # Determine which user to remove
        user_id_to_remove = request.user_id.value if request.HasField("user_id") else context.user_id

        # Check if the target user is the event owner (only after permission check)
        if event.owner_user_id == user_id_to_remove:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_cant_remove_owner_as_organizer")

        # Check permissions: either an organizer removing an organizer OR you're the event owner
        if not _can_edit_event(session, event, context.user_id):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_edit_permission_denied")

        # Find the organizer to remove
        organizer_to_remove = session.execute(
            select(EventOrganizer)
            .where(EventOrganizer.user_id == user_id_to_remove)
            .where(EventOrganizer.event_id == event.id)
        ).scalar_one_or_none()

        if not organizer_to_remove:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "event_not_an_organizer")

        session.delete(organizer_to_remove)

        return empty_pb2.Empty()

    def GetEventCalendarFile(
        self, request: events_pb2.GetEventCalendarFileReq, context: CouchersContext, session: Session
    ) -> httpbody_pb2.HttpBody:
        res = _get_event_and_occurrence_one_or_none(session, occurrence_id=request.event_id, context=context)
        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        _, occurrence_db = res

        event_pb = event_to_pb(session, occurrence_db, context)
        ics_data = create_event_ics_calendar(event_pb, context.localization).to_ical()
        return httpbody_pb2.HttpBody(content_type="text/calendar", data=ics_data)
