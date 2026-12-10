"""
Background job servicers
"""

import logging
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from math import cos, pi, sin
from random import sample
from typing import Any
from zoneinfo import ZoneInfo

import requests
from google.protobuf import empty_pb2
from psycopg.types.range import TimestamptzRange
from sqlalchemy import ColumnElement, Date, Float, Function, Integer, select
from sqlalchemy.orm import InstrumentedAttribute, Session, aliased
from sqlalchemy.sql import (
    and_,
    case,
    cast,
    delete,
    distinct,
    exists,
    extract,
    func,
    not_,
    or_,
    union_all,
    update,
)

from couchers import experimentation
from couchers.config import config
from couchers.constants import (
    ACTIVENESS_PROBE_EXPIRY_TIME,
    ACTIVENESS_PROBE_INACTIVITY_PERIOD,
    ACTIVENESS_PROBE_TIME_REMINDERS,
    EVENT_RECURRENCE_MIN_SCHEDULED_OCCURRENCES,
    EVENT_RECURRENCE_SCHEDULE_WINDOW,
    EVENT_REMINDER_TIMEDELTA,
    HOST_REQUEST_MAX_REMINDERS,
    HOST_REQUEST_REMINDER_INTERVAL,
    MISSED_MESSAGES_DELAY,
    MISSED_MESSAGES_DELAY_WITH_PUSH,
    MISSED_MESSAGES_LOOKBACK,
    MODERATION_AUTO_APPROVE_FLAG_PRIORITY,
)
from couchers.context import make_background_user_context, make_notification_user_context
from couchers.crypto import (
    USER_LOCATION_RANDOMIZATION_NAME,
    asym_encrypt,
    b64decode,
    get_secret,
    simple_decrypt,
    stable_secure_uniform,
)
from couchers.db import session_scope
from couchers.email.dev import print_dev_email
from couchers.email.smtp import send_smtp_email
from couchers.event_log import log_event
from couchers.event_recurrence import make_every_nth_week_rrule, schedule_occurrences
from couchers.helpers.badges import user_add_badge, user_remove_badge
from couchers.helpers.community_checks import run_community_checks
from couchers.helpers.completed_profile import has_completed_profile_expression
from couchers.helpers.group_chats import is_newest_subscription, is_unseen
from couchers.helpers.hosting_meetup_status import record_hosting_meetup_status
from couchers.helpers.postal_verification import alert_postcards_need_review, postcard_is_stuck
from couchers.materialized_views import (
    UserResponseRate,
)
from couchers.metrics import (
    moderation_auto_approved_counter,
    postcards_sent_counter,
    push_notification_counter,
    strong_verification_completions_counter,
)
from couchers.models import (
    AccountDeletionToken,
    ActivenessProbe,
    ActivenessProbeStatus,
    AttendeeStatus,
    Cluster,
    ClusterRole,
    ClusterSubscription,
    Event,
    EventOccurrence,
    EventOccurrenceAttendee,
    EventOrganizer,
    EventRecurrence,
    GroupChat,
    GroupChatSubscription,
    HostingMeetupStatusSource,
    HostingStatus,
    HostRequest,
    HostRequestStatus,
    Invoice,
    LoginToken,
    MeetupStatus,
    Message,
    MessageType,
    ModerationAction,
    ModerationLog,
    ModerationObjectType,
    ModerationQueueItem,
    ModerationState,
    ModerationTrigger,
    PassportSex,
    PasswordResetToken,
    PhotoGallery,
    PostalVerificationAttempt,
    PostalVerificationFailReason,
    PostalVerificationStatus,
    PushNotificationDeliveryAttempt,
    PushNotificationSubscription,
    Reference,
    StrongVerificationAttempt,
    StrongVerificationAttemptStatus,
    Thread,
    User,
    UserBadge,
    Volunteer,
    get_moderated_models,
)
from couchers.models.notifications import NotificationTopicAction
from couchers.moderation.utils import auto_approve_due_queue_items, create_moderation
from couchers.notifications.expo_api import get_expo_push_receipts
from couchers.notifications.notify import notify
from couchers.postal.bypass import email_verification_code_instead_of_posting
from couchers.postal.my_postcard import AddressRejectedError, authenticate, get_order_ids, send_postcard
from couchers.proto import moderation_pb2, notification_data_pb2
from couchers.proto.internal import internal_pb2, jobs_pb2
from couchers.resources import get_badge_dict, get_static_badge_dict
from couchers.sentry import report_error, report_message
from couchers.servicers.api import user_model_to_pb
from couchers.servicers.events import (
    event_to_pb,
)
from couchers.servicers.moderation import Moderation
from couchers.servicers.requests import host_request_to_pb
from couchers.sql import (
    users_visible_to_each_other,
    where_moderated_content_visible,
    where_moderated_content_visible_to_user_column,
    where_user_columns_visible_to_each_other,
    where_users_column_visible,
)
from couchers.tasks import enforce_community_memberships as tasks_enforce_community_memberships
from couchers.tasks import send_duplicate_strong_verification_email
from couchers.utils import (
    Timestamp_from_datetime,
    create_coordinate,
    get_coordinates,
    not_none,
    now,
    today_in_timezone,
)

logger = logging.getLogger(__name__)


def send_email(payload: jobs_pb2.SendEmailPayload) -> None:
    logger.info(f"Sending email with subject '{payload.subject}' to '{payload.recipient}'")
    # selects a "sender", which either prints the email to the logger or sends it out with SMTP
    sender = send_smtp_email if config.ENABLE_EMAIL else print_dev_email
    # the sender must return a models.Email object that can be added to the database
    email = sender(payload)
    with session_scope() as session:
        session.add(email)


def purge_login_tokens(payload: empty_pb2.Empty) -> None:
    logger.info("Purging login tokens")
    with session_scope() as session:
        session.execute(delete(LoginToken).where(~LoginToken.is_valid).execution_options(synchronize_session=False))


def purge_password_reset_tokens(payload: empty_pb2.Empty) -> None:
    logger.info("Purging login tokens")
    with session_scope() as session:
        session.execute(
            delete(PasswordResetToken).where(~PasswordResetToken.is_valid).execution_options(synchronize_session=False)
        )


def purge_account_deletion_tokens(payload: empty_pb2.Empty) -> None:
    logger.info("Purging account deletion tokens")
    with session_scope() as session:
        session.execute(
            delete(AccountDeletionToken)
            .where(~AccountDeletionToken.is_valid)
            .execution_options(synchronize_session=False)
        )


def _message_unseen_long_enough(user_id_column: InstrumentedAttribute[int]) -> ColumnElement[bool]:
    """
    Whether `Message` has gone unseen long enough to email the given user about it.

    Note that a subscription we can still push to is not proof the user sees those pushes: they may
    have revoked notification permission in their OS settings without the token going stale. Such
    users still get the email, just a day late.
    """
    has_active_push_subscription = (
        select(PushNotificationSubscription.id)
        .where(PushNotificationSubscription.user_id == user_id_column)
        .where(PushNotificationSubscription.disabled_at > func.now())
        .exists()
    )
    return Message.time < case(
        (has_active_push_subscription, now() - MISSED_MESSAGES_DELAY_WITH_PUSH),
        else_=now() - MISSED_MESSAGES_DELAY,
    )


def send_message_notifications(payload: empty_pb2.Empty) -> None:
    """
    Sends out email notifications for messages that have been unseen for a long enough time
    """
    # very crude and dumb algorithm
    logger.info("Sending out email notifications for unseen messages")

    with session_scope() as session:
        # users who have unnotified messages older than 5 minutes in any group chat
        users = (
            session.execute(
                where_moderated_content_visible_to_user_column(
                    select(User)
                    .join(GroupChatSubscription, GroupChatSubscription.user_id == User.id)
                    .join(Message, Message.conversation_id == GroupChatSubscription.group_chat_id)
                    .join(GroupChat, GroupChat.conversation_id == GroupChatSubscription.group_chat_id),
                    GroupChat,
                    User.id,
                )
                .where(not_(GroupChatSubscription.is_muted))
                .where(User.is_visible)
                .where(is_newest_subscription(User.id))
                .where(is_unseen(Message, GroupChatSubscription))
                .where(Message.id > User.last_notified_message_id)
                .where(_message_unseen_long_enough(User.id))
                .where(Message.time > now() - MISSED_MESSAGES_LOOKBACK)
                .where(Message.message_type == MessageType.text)  # TODO: only text messages for now
            )
            .scalars()
            .unique()
        )

        for user in users:
            context = make_notification_user_context(user_id=user.id)
            # now actually grab all the group chats, not just less than 5 min old
            subquery = (
                where_users_column_visible(
                    where_moderated_content_visible(
                        select(
                            GroupChatSubscription.group_chat_id.label("group_chat_id"),
                            func.max(GroupChatSubscription.id).label("group_chat_subscriptions_id"),
                            func.max(Message.id).label("message_id"),
                            func.count(Message.id).label("unseen_count"),
                        )
                        .join(Message, Message.conversation_id == GroupChatSubscription.group_chat_id)
                        .join(GroupChat, GroupChat.conversation_id == GroupChatSubscription.group_chat_id),
                        context,
                        GroupChat,
                        is_list_operation=True,
                    )
                    .where(GroupChatSubscription.user_id == user.id)
                    .where(not_(GroupChatSubscription.is_muted))
                    .where(is_newest_subscription(user.id))
                    .where(Message.id > user.last_notified_message_id)
                    .where(is_unseen(Message, GroupChatSubscription))
                    .where(Message.message_type == MessageType.text),  # TODO: only text messages for now
                    context,
                    Message.author_id,
                )
                .group_by(GroupChatSubscription.group_chat_id)
                .order_by(func.max(Message.id).desc())
                .subquery()
            )

            unseen_messages = session.execute(
                where_moderated_content_visible(
                    select(GroupChat, Message, subquery.c.unseen_count)
                    .join(subquery, subquery.c.message_id == Message.id)
                    .join(GroupChat, GroupChat.conversation_id == subquery.c.group_chat_id),
                    context,
                    GroupChat,
                    is_list_operation=True,
                ).order_by(subquery.c.message_id.desc())
            ).all()

            if not unseen_messages:
                continue

            user.last_notified_message_id = max(message.id for _, message, _ in unseen_messages)

            notify(
                session,
                user_id=user.id,
                topic_action=NotificationTopicAction.chat__missed_messages,
                key="",
                data=notification_data_pb2.ChatMissedMessages(
                    messages=[
                        notification_data_pb2.ChatMessage(
                            author=user_model_to_pb(
                                message.author,
                                session,
                                context,
                            ),
                            text=message.text,
                            group_chat_id=message.conversation_id,
                            group_chat_title=group_chat.title or None,
                            unseen_count=unseen_count,
                        )
                        for group_chat, message, unseen_count in unseen_messages
                    ],
                ),
            )
            session.commit()


def send_request_notifications(payload: empty_pb2.Empty) -> None:
    """
    Sends out email notifications for unseen messages in host requests (as surfer or host)
    """
    logger.info("Sending out email notifications for unseen messages in host requests")

    with session_scope() as session:
        # Get all candidate users who might have unseen request messages.
        # Drive from host_requests/messages (selective) rather than scanning all users (expensive).
        initiator_ids = (
            select(User.id)
            .join(HostRequest, HostRequest.initiator_user_id == User.id)
            .join(Message, Message.conversation_id == HostRequest.conversation_id)
            .where(User.is_visible)
            .where(Message.id > HostRequest.initiator_last_seen_message_id)
            .where(Message.id > User.last_notified_request_message_id)
            .where(_message_unseen_long_enough(User.id))
            .where(Message.time > now() - MISSED_MESSAGES_LOOKBACK)
            .where(Message.message_type == MessageType.text)
        )
        recipient_ids = (
            select(User.id)
            .join(HostRequest, HostRequest.recipient_user_id == User.id)
            .join(Message, Message.conversation_id == HostRequest.conversation_id)
            .where(User.is_visible)
            .where(Message.id > HostRequest.recipient_last_seen_message_id)
            .where(Message.id > User.last_notified_request_message_id)
            .where(_message_unseen_long_enough(User.id))
            .where(Message.time > now() - MISSED_MESSAGES_LOOKBACK)
            .where(Message.message_type == MessageType.text)
        )
        candidate_user_ids = session.execute(union_all(initiator_ids, recipient_ids)).scalars().unique().all()

        for user_id in candidate_user_ids:
            context = make_notification_user_context(user_id=user_id)

            # requests this user initiated
            initiated_reqs = session.execute(
                where_users_column_visible(
                    where_moderated_content_visible_to_user_column(
                        select(User, HostRequest, func.max(Message.id))
                        .where(User.id == user_id)
                        .join(HostRequest, HostRequest.initiator_user_id == User.id),
                        HostRequest,
                        HostRequest.initiator_user_id,
                    ),
                    context,
                    HostRequest.recipient_user_id,
                )
                .join(Message, Message.conversation_id == HostRequest.conversation_id)
                .where(Message.id > HostRequest.initiator_last_seen_message_id)
                .where(Message.id > User.last_notified_request_message_id)
                .where(_message_unseen_long_enough(User.id))
                .where(Message.message_type == MessageType.text)
                .group_by(User, HostRequest)  # type: ignore[arg-type]
            ).all()

            # requests this user received
            received_reqs = session.execute(
                where_users_column_visible(
                    where_moderated_content_visible_to_user_column(
                        select(User, HostRequest, func.max(Message.id))
                        .where(User.id == user_id)
                        .join(HostRequest, HostRequest.recipient_user_id == User.id),
                        HostRequest,
                        HostRequest.recipient_user_id,
                    ),
                    context,
                    HostRequest.initiator_user_id,
                )
                .join(Message, Message.conversation_id == HostRequest.conversation_id)
                .where(Message.id > HostRequest.recipient_last_seen_message_id)
                .where(Message.id > User.last_notified_request_message_id)
                .where(_message_unseen_long_enough(User.id))
                .where(Message.message_type == MessageType.text)
                .group_by(User, HostRequest)  # type: ignore[arg-type]
            ).all()

            for user, host_request, max_message_id in initiated_reqs:
                user.last_notified_request_message_id = max(user.last_notified_request_message_id, max_message_id)
                session.flush()

                notify(
                    session,
                    user_id=user.id,
                    topic_action=NotificationTopicAction.host_request__missed_messages,
                    key=str(host_request.conversation_id),
                    data=notification_data_pb2.StayMissedMessages(
                        host_request=host_request_to_pb(host_request, session, context),
                        counterparty=user_model_to_pb(host_request.recipient, session, context),
                        # Notification to the recipient == message from the initiator
                        counterparty_is_initiator=user.id == host_request.recipient_user_id,
                    ),
                    moderation_state_id=host_request.moderation_state_id,
                )

            for user, host_request, max_message_id in received_reqs:
                user.last_notified_request_message_id = max(user.last_notified_request_message_id, max_message_id)
                session.flush()

                # When a host request is created, the recipient immediately receives a
                # host_request__create notification that includes the initial message text.
                # A few minutes later, this background job sees that same message as "unseen"
                # (the recipient hasn't opened the request yet) and would send a duplicate
                # missed_messages notification.
                #
                # To prevent this, we check if the only unseen text message in this host
                # request is the very first text message in the conversation (i.e. the
                # creation message). If so, we skip sending missed_messages — the user was
                # already notified via host_request__create.
                #
                # Advancing last_notified_request_message_id above is safe even when we skip
                # the notification: this watermark is only ever advanced when we process all
                # unseen messages for the user, so skipping one notification doesn't cause us
                # to miss future messages in other host requests.
                only_creation_message = not session.execute(
                    select(
                        select(func.count())
                        .where(Message.conversation_id == host_request.conversation_id)
                        .where(Message.message_type == MessageType.text)
                        .scalar_subquery()
                        > 1
                    )
                ).scalar_one()
                if only_creation_message:
                    continue

                notify(
                    session,
                    user_id=user.id,
                    topic_action=NotificationTopicAction.host_request__missed_messages,
                    key=str(host_request.conversation_id),
                    data=notification_data_pb2.StayMissedMessages(
                        host_request=host_request_to_pb(host_request, session, context),
                        counterparty=user_model_to_pb(host_request.initiator, session, context),
                        # Notification to the recipient == message from the initiator
                        counterparty_is_initiator=user.id == host_request.recipient_user_id,
                    ),
                    moderation_state_id=host_request.moderation_state_id,
                )


def send_onboarding_emails(payload: empty_pb2.Empty) -> None:
    """
    Sends out onboarding emails
    """
    logger.info("Sending out onboarding emails")

    with session_scope() as session:
        # first onboarding email
        users = (
            session.execute(select(User).where(User.is_visible).where(User.onboarding_emails_sent == 0)).scalars().all()
        )

        for user in users:
            notify(
                session,
                user_id=user.id,
                topic_action=NotificationTopicAction.onboarding__reminder,
                key="1",
            )
            user.onboarding_emails_sent = 1
            user.last_onboarding_email_sent = now()
            session.commit()

        # second onboarding email
        # sent after a week if the user has no profile or their "about me" section is less than 20 characters long
        users = (
            session.execute(
                select(User)
                .where(User.is_visible)
                .where(User.onboarding_emails_sent == 1)
                .where(now() - User.last_onboarding_email_sent > timedelta(days=7))
                .where(~has_completed_profile_expression())
            )
            .scalars()
            .all()
        )

        for user in users:
            notify(
                session,
                user_id=user.id,
                topic_action=NotificationTopicAction.onboarding__reminder,
                key="2",
            )
            user.onboarding_emails_sent = 2
            user.last_onboarding_email_sent = now()
            session.commit()


def send_reference_reminders(payload: empty_pb2.Empty) -> None:
    """
    Sends out reminders to write references after hosting/staying
    """
    logger.info("Sending out reference reminder emails")

    # Keep this in chronological order!
    reference_reminder_schedule = [
        # (number, timedelta before we stop being able to write a ref, text for how long they have left to write the ref)
        # the end time to write a reference is supposed to be midnight in the host's timezone
        # 8 pm ish on the last day of the stay
        (1, timedelta(days=15) - timedelta(hours=20), 14),
        # 2 pm ish a week after stay
        (2, timedelta(days=8) - timedelta(hours=14), 7),
        # 10 am ish 3 days before end of time to write ref
        (3, timedelta(days=4) - timedelta(hours=10), 3),
    ]

    with session_scope() as session:
        # iterate the reminders in backwards order, so if we missed out on one we don't send duplicates
        for reminder_number, reminder_time, reminder_days_left in reversed(reference_reminder_schedule):
            user = aliased(User)
            other_user = aliased(User)
            # the two halves split on the conversation role, since that's the axis the reminder counters and
            # didnt_meetup columns live on
            surfed_col = (HostRequest.surfer_user_id == user.id).label("surfed")
            # initiators needing to write a ref
            q1 = (
                select(surfed_col, HostRequest, user, other_user)
                .join(user, user.id == HostRequest.initiator_user_id)
                .join(other_user, other_user.id == HostRequest.recipient_user_id)
                .outerjoin(
                    Reference,
                    and_(
                        Reference.host_request_id == HostRequest.conversation_id,
                        # if no reference is found in this join, then the initiator has not written a ref
                        Reference.from_user_id == HostRequest.initiator_user_id,
                    ),
                )
                .where(Reference.id == None)
                .where(HostRequest.can_write_reference)
                .where(HostRequest.initiator_sent_reference_reminders < reminder_number)
                .where(HostRequest.end_time_to_write_reference - reminder_time < now())
                .where(HostRequest.initiator_reason_didnt_meetup == None)
                .where(users_visible_to_each_other(self_user=user, other_user=other_user))
            )

            # recipients needing to write a ref
            q2 = (
                select(surfed_col, HostRequest, user, other_user)
                .join(user, user.id == HostRequest.recipient_user_id)
                .join(other_user, other_user.id == HostRequest.initiator_user_id)
                .outerjoin(
                    Reference,
                    and_(
                        Reference.host_request_id == HostRequest.conversation_id,
                        # if no reference is found in this join, then the recipient has not written a ref
                        Reference.from_user_id == HostRequest.recipient_user_id,
                    ),
                )
                .where(Reference.id == None)
                .where(HostRequest.can_write_reference)
                .where(HostRequest.recipient_sent_reference_reminders < reminder_number)
                .where(HostRequest.end_time_to_write_reference - reminder_time < now())
                .where(HostRequest.recipient_reason_didnt_meetup == None)
                .where(users_visible_to_each_other(self_user=user, other_user=other_user))
            )

            union = union_all(q1, q2).subquery()
            query = select(
                union.c[0].label("surfed"),
                aliased(HostRequest, union),
                aliased(user, union),
                aliased(other_user, union),
            )
            reference_reminders = session.execute(query).all()

            for surfed, host_request, user, other_user in reference_reminders:
                # visibility and blocking already checked in sql
                assert user.is_visible
                context = make_notification_user_context(user_id=user.id)
                topic_action = (
                    NotificationTopicAction.reference__reminder_surfed
                    if surfed
                    else NotificationTopicAction.reference__reminder_hosted
                )
                notify(
                    session,
                    user_id=user.id,
                    topic_action=topic_action,
                    key=str(host_request.conversation_id),
                    data=notification_data_pb2.ReferenceReminder(
                        host_request_id=host_request.conversation_id,
                        other_user=user_model_to_pb(other_user, session, context),
                        days_left=reminder_days_left,
                    ),
                )
                if user.id == host_request.initiator_user_id:
                    host_request.initiator_sent_reference_reminders = reminder_number
                else:
                    host_request.recipient_sent_reference_reminders = reminder_number
                session.commit()


def send_host_request_reminders(payload: empty_pb2.Empty) -> None:
    with session_scope() as session:
        host_has_sent_message = select(1).where(
            Message.conversation_id == HostRequest.conversation_id, Message.author_id == HostRequest.recipient_user_id
        )

        requests = (
            session.execute(
                where_user_columns_visible_to_each_other(
                    where_moderated_content_visible_to_user_column(
                        select(HostRequest),
                        HostRequest,
                        HostRequest.recipient_user_id,
                    )
                    .where(HostRequest.status == HostRequestStatus.pending)
                    .where(HostRequest.recipient_sent_request_reminders < HOST_REQUEST_MAX_REMINDERS)
                    .where(HostRequest.start_time > func.now())
                    .where((func.now() - HostRequest.last_sent_request_reminder_time) >= HOST_REQUEST_REMINDER_INTERVAL)
                    .where(~exists(host_has_sent_message)),
                    self_column=HostRequest.recipient_user_id,
                    other_column=HostRequest.initiator_user_id,
                )
            )
            .scalars()
            .all()
        )

        for host_request in requests:
            host_request.recipient_sent_request_reminders += 1
            host_request.last_sent_request_reminder_time = now()

            context = make_notification_user_context(user_id=host_request.recipient_user_id)
            notify(
                session,
                user_id=host_request.recipient_user_id,
                topic_action=NotificationTopicAction.host_request__reminder,
                key=str(host_request.conversation_id),
                data=notification_data_pb2.StayReminder(
                    host_request=host_request_to_pb(host_request, session, context),
                    initiator=user_model_to_pb(host_request.initiator, session, context),
                ),
                moderation_state_id=host_request.moderation_state_id,
            )

            session.commit()


def add_users_to_email_list(payload: empty_pb2.Empty) -> None:
    if not experimentation.get_global_boolean_value("listmonk_enabled", default=False):
        logger.info("Not adding users to mailing list")
        return

    sess = requests.Session()
    sess.auth = (config.LISTMONK_API_USERNAME, config.LISTMONK_API_KEY)

    def sync_subscriber(user: User, status: str) -> None:
        if status == "blocklisted":
            r = sess.put(
                config.LISTMONK_BASE_URL + "/api/subscribers/query/blocklist",
                json={"query": f"subscribers.attribs->>'couchers_user_id' = '{user.id}'"},
                timeout=10,
            )
            if r.status_code != 200:
                raise Exception("Failed to update user mailing list status")
            return

        r = sess.post(
            config.LISTMONK_BASE_URL + "/api/subscribers",
            json={
                "email": user.email,
                "name": user.name,
                "lists": [config.LISTMONK_LIST_ID],
                "preconfirm_subscriptions": True,
                "attribs": {"couchers_user_id": user.id},
                "status": status,
            },
            timeout=10,
        )
        # the API returns 409 if the subscriber already exists
        if r.status_code not in (200, 409):
            raise Exception("Failed to update user mailing list status")

    logger.info("Adding users to mailing list")

    while True:
        with session_scope() as session:
            user = session.execute(
                select(User)
                .where(User.banned_at == None)
                .where(User.deleted_at == None)
                .where(User.shadowed_at == None)
                .where(User.in_sync_with_newsletter == False)
                .limit(1)
            ).scalar_one_or_none()
            if not user:
                logger.info("Finished adding users to mailing list")
                break

            if not user.opt_out_of_newsletter:
                sync_subscriber(user, "enabled")

            user.in_sync_with_newsletter = True
            session.commit()

    if experimentation.get_global_boolean_value("remove_removed_users_from_mailing_list_enabled", default=False):
        cutoff = now() - timedelta(hours=6)
        removed = or_(User.deleted_at != None, User.banned_at < cutoff, User.shadowed_at < cutoff)

        with session_scope() as session:
            session.execute(
                update(User)
                .where(removed)
                .where(User.opt_out_of_newsletter == False)
                .values(opt_out_of_newsletter=True, in_sync_with_newsletter=False)
            )
            session.commit()

        while True:
            with session_scope() as session:
                user = session.execute(
                    select(User).where(removed).where(User.in_sync_with_newsletter == False).limit(1)
                ).scalar_one_or_none()
                if not user:
                    logger.info("Finished removing users from mailing list")
                    return

                sync_subscriber(user, "blocklisted")
                user.in_sync_with_newsletter = True
                session.commit()


def enforce_community_membership(payload: empty_pb2.Empty) -> None:
    tasks_enforce_community_memberships()


def check_communities(payload: empty_pb2.Empty) -> None:
    with session_scope() as session:
        run_community_checks(session, now())


def update_recommendation_scores(payload: empty_pb2.Empty) -> None:
    text_fields = [
        User.hometown,
        User.occupation,
        User.education,
        User.about_me,
        User.things_i_like,
        User.about_place,
        User.additional_information,
        User.pet_details,
        User.kid_details,
        User.housemate_details,
        User.other_host_info,
        User.sleeping_details,
        User.area,
        User.house_rules,
    ]
    home_fields = [User.about_place, User.other_host_info, User.sleeping_details, User.area, User.house_rules]

    def int_(stmt: Any) -> Function[int]:
        return func.coalesce(cast(stmt, Integer), 0)

    def float_(stmt: Any) -> Function[float]:
        return func.coalesce(cast(stmt, Float), 0.0)

    with session_scope() as session:
        # profile
        profile_text = ""
        for field in text_fields:
            profile_text += func.coalesce(field, "")  # type: ignore[assignment]
        text_length = func.length(profile_text)
        home_text = ""
        for field in home_fields:
            home_text += func.coalesce(field, "")  # type: ignore[assignment]
        home_length = func.length(home_text)

        filled_profile = int_(has_completed_profile_expression())
        has_text = int_(text_length > 500)
        long_text = int_(text_length > 2000)
        can_host = int_(User.hosting_status == HostingStatus.can_host)
        may_host = int_(User.hosting_status == HostingStatus.maybe)
        cant_host = int_(User.hosting_status == HostingStatus.cant_host)
        filled_home = int_(User.has_completed_my_home)
        filled_home_lots = int_(home_length > 200)
        hosting_status_points = 5 * can_host - 5 * may_host - 10 * cant_host
        profile_points = 5 * filled_profile + 2 * has_text + 3 * long_text + 5 * filled_home + 10 * filled_home_lots

        # references
        left_ref_expr = int_(1).label("left_reference")
        left_refs_subquery = (
            select(Reference.from_user_id.label("user_id"), left_ref_expr).group_by(Reference.from_user_id).subquery()
        )
        left_reference = int_(left_refs_subquery.c.left_reference)
        has_reference_expr = int_(func.count(Reference.id) >= 1).label("has_reference")
        ref_count_expr = int_(func.count(Reference.id)).label("ref_count")
        ref_avg_expr = func.avg(1.4 * (Reference.rating - 0.3)).label("ref_avg")
        has_multiple_types_expr = int_(func.count(distinct(Reference.reference_type)) >= 2).label("has_multiple_types")
        has_bad_ref_expr = int_(func.sum(int_((Reference.rating <= 0.2) | (~Reference.was_appropriate))) >= 1).label(
            "has_bad_ref"
        )
        received_ref_subquery = (
            select(
                Reference.to_user_id.label("user_id"),
                has_reference_expr,
                has_multiple_types_expr,
                has_bad_ref_expr,
                ref_count_expr,
                ref_avg_expr,
            )
            .group_by(Reference.to_user_id)
            .subquery()
        )
        has_multiple_types = int_(received_ref_subquery.c.has_multiple_types)
        has_reference = int_(received_ref_subquery.c.has_reference)
        has_bad_reference = int_(received_ref_subquery.c.has_bad_ref)
        rating_score = float_(
            received_ref_subquery.c.ref_avg
            * (
                2 * func.least(received_ref_subquery.c.ref_count, 5)
                + func.greatest(received_ref_subquery.c.ref_count - 5, 0)
            )
        )
        ref_score = 2 * has_reference + has_multiple_types + left_reference - 5 * has_bad_reference + rating_score

        # activeness
        recently_active = int_(User.last_active >= now() - timedelta(days=180))
        very_recently_active = int_(User.last_active >= now() - timedelta(days=14))
        recently_messaged = int_(func.max(Message.time) > now() - timedelta(days=14))
        messaged_lots = int_(func.count(Message.id) > 5)
        messaging_points_subquery = (recently_messaged + messaged_lots).label("messaging_points")
        messaging_subquery = (
            select(Message.author_id.label("user_id"), messaging_points_subquery)
            .where(Message.message_type == MessageType.text)
            .group_by(Message.author_id)
            .subquery()
        )
        activeness_points = recently_active + 2 * very_recently_active + int_(messaging_subquery.c.messaging_points)

        # verification
        cb_subquery = (
            select(ClusterSubscription.user_id.label("user_id"), func.min(Cluster.parent_node_id).label("min_node_id"))
            .join(Cluster, Cluster.id == ClusterSubscription.cluster_id)
            .where(ClusterSubscription.role == ClusterRole.admin)
            .where(Cluster.is_official_cluster)
            .group_by(ClusterSubscription.user_id)
            .subquery()
        )
        min_node_id = cb_subquery.c.min_node_id
        cb = int_(min_node_id >= 1)
        wcb = int_(min_node_id == 1)
        badge_points = {
            "founder": 100,
            "board_member": 20,
            "past_board_member": 5,
            "strong_verification": 3,
            "volunteer": 3,
            "past_volunteer": 2,
            "postal_verified": 2,
            "donor": 1,
            "phone_verified": 1,
        }

        badge_subquery = (
            select(
                UserBadge.user_id.label("user_id"),
                func.sum(case(badge_points, value=UserBadge.badge_id, else_=0)).label("badge_points"),
            )
            .group_by(UserBadge.user_id)
            .subquery()
        )

        other_points = 0.0 + 10 * wcb + 5 * cb + int_(badge_subquery.c.badge_points)

        # response rate
        hr_subquery = select(
            UserResponseRate.user_id,
            float_(extract("epoch", UserResponseRate.response_time_33p) / 60.0).label("response_time_33p"),
            float_(extract("epoch", UserResponseRate.response_time_66p) / 60.0).label("response_time_66p"),
        ).subquery()
        response_time_33p = hr_subquery.c.response_time_33p
        response_time_66p = hr_subquery.c.response_time_66p
        # be careful with nulls
        response_rate_points = -10 * int_(response_time_33p > 60 * 96.0) + 5 * int_(response_time_66p < 60 * 96.0)

        recommendation_score = (
            hosting_status_points + profile_points + ref_score + activeness_points + other_points + response_rate_points
        )

        scores = (
            select(User.id.label("user_id"), recommendation_score.label("score"))
            .outerjoin(messaging_subquery, messaging_subquery.c.user_id == User.id)
            .outerjoin(left_refs_subquery, left_refs_subquery.c.user_id == User.id)
            .outerjoin(badge_subquery, badge_subquery.c.user_id == User.id)
            .outerjoin(received_ref_subquery, received_ref_subquery.c.user_id == User.id)
            .outerjoin(cb_subquery, cb_subquery.c.user_id == User.id)
            .outerjoin(hr_subquery, hr_subquery.c.user_id == User.id)
        ).subquery()

        session.execute(update(User).values(recommendation_score=scores.c.score).where(User.id == scores.c.user_id))

    logger.info("Updated recommendation scores")


def update_badges(payload: empty_pb2.Empty) -> None:
    with session_scope() as session:

        def update_badge(badge_id: str, members: Sequence[int]) -> None:
            badge = get_badge_dict()[badge_id]
            # this batch job has no per-user context to evaluate the gate against, so it's global
            if badge.flag is not None and not experimentation.get_global_boolean_value(badge.flag, default=True):
                members = []
            user_ids = session.execute(select(UserBadge.user_id).where(UserBadge.badge_id == badge.id)).scalars().all()
            # in case the user ids don't exist in the db
            actual_members = session.execute(select(User.id).where(User.id.in_(members))).scalars().all()
            # we should add the badge to these
            add = set(actual_members) - set(user_ids)
            # we should remove the badge from these
            remove = set(user_ids) - set(actual_members)
            for user_id in add:
                user_add_badge(session, user_id, badge.id)

            for user_id in remove:
                user_remove_badge(session, user_id, badge.id)

        update_badge("founder", get_static_badge_dict()["founder"])
        update_badge("board_member", get_static_badge_dict()["board_member"])
        update_badge("past_board_member", get_static_badge_dict()["past_board_member"])
        update_badge("donor", session.execute(select(User.id).where(User.last_donated.is_not(None))).scalars().all())
        # a little over a year, so that someone donating once a year keeps the badge while their next donation is late
        update_badge(
            "patron",
            session.execute(
                select(Invoice.user_id)
                .where(Invoice.created >= now() - timedelta(days=370))
                .group_by(Invoice.user_id)
                .having(func.sum(Invoice.amount) >= 50)
            )
            .scalars()
            .all(),
        )
        update_badge("moderator", session.execute(select(User.id).where(User.is_superuser)).scalars().all())
        update_badge("phone_verified", session.execute(select(User.id).where(User.phone_is_verified)).scalars().all())
        update_badge(
            "postal_verified",
            session.execute(select(PostalVerificationAttempt.user_id).where(PostalVerificationAttempt.is_valid))
            .scalars()
            .all(),
        )
        # strong verification requires passport on file + gender/sex correspondence and date of birth match
        update_badge(
            "strong_verification",
            session.execute(
                select(User.id)
                .join(StrongVerificationAttempt, StrongVerificationAttempt.user_id == User.id)
                .where(StrongVerificationAttempt.has_strong_verification(User))
            )
            .scalars()
            .all(),
        )
        # volunteer badge for active volunteers (stopped_volunteering is null)
        update_badge(
            "volunteer",
            session.execute(select(Volunteer.user_id).where(Volunteer.stopped_volunteering.is_(None))).scalars().all(),
        )
        # past_volunteer badge for past volunteers (stopped_volunteering is not null)
        update_badge(
            "past_volunteer",
            session.execute(select(Volunteer.user_id).where(Volunteer.stopped_volunteering.is_not(None)))
            .scalars()
            .all(),
        )


def finalize_strong_verification(payload: jobs_pb2.FinalizeStrongVerificationPayload) -> None:
    with session_scope() as session:
        verification_attempt = session.execute(
            select(StrongVerificationAttempt)
            .where(StrongVerificationAttempt.id == payload.verification_attempt_id)
            .where(StrongVerificationAttempt.status == StrongVerificationAttemptStatus.in_progress_waiting_on_backend)
        ).scalar_one()
        response = requests.post(
            "https://passportreader.app/api/v1/session.get",
            auth=(config.IRIS_ID_PUBKEY, config.IRIS_ID_SECRET),
            json={"id": verification_attempt.iris_session_id},
            timeout=10,
            verify="/etc/ssl/certs/ca-certificates.crt",
        )
        if response.status_code != 200:
            raise Exception(f"Iris didn't return 200: {response.text}")
        json_data = response.json()
        reference_payload = internal_pb2.VerificationReferencePayload.FromString(
            simple_decrypt("iris_callback", b64decode(json_data["reference"]))
        )
        assert verification_attempt.user_id == reference_payload.user_id
        assert verification_attempt.verification_attempt_token == reference_payload.verification_attempt_token
        assert verification_attempt.iris_session_id == json_data["id"]
        assert json_data["state"] == "APPROVED"

        if json_data["document_type"] != "PASSPORT":
            verification_attempt.status = StrongVerificationAttemptStatus.failed
            notify(
                session,
                user_id=verification_attempt.user_id,
                topic_action=NotificationTopicAction.verification__sv_fail,
                key="",
                data=notification_data_pb2.VerificationSVFail(
                    reason=notification_data_pb2.SV_FAIL_REASON_NOT_A_PASSPORT
                ),
            )
            return

        assert json_data["document_type"] == "PASSPORT"

        expiry_date = date.fromisoformat(json_data["expiry_date"])
        nationality = json_data["nationality"]
        last_three_document_chars = json_data["document_number"][-3:]

        existing_attempt = session.execute(
            select(StrongVerificationAttempt)
            .where(StrongVerificationAttempt.passport_expiry_date == expiry_date)
            .where(StrongVerificationAttempt.passport_nationality == nationality)
            .where(StrongVerificationAttempt.passport_last_three_document_chars == last_three_document_chars)
            .order_by(StrongVerificationAttempt.id)
            .limit(1)
        ).scalar_one_or_none()

        verification_attempt.has_minimal_data = True
        verification_attempt.passport_expiry_date = expiry_date
        verification_attempt.passport_nationality = nationality
        verification_attempt.passport_last_three_document_chars = last_three_document_chars

        if existing_attempt:
            verification_attempt.status = StrongVerificationAttemptStatus.duplicate

            if existing_attempt.user_id != verification_attempt.user_id:
                session.flush()
                send_duplicate_strong_verification_email(session, existing_attempt, verification_attempt)

            notify(
                session,
                user_id=verification_attempt.user_id,
                topic_action=NotificationTopicAction.verification__sv_fail,
                key="",
                data=notification_data_pb2.VerificationSVFail(reason=notification_data_pb2.SV_FAIL_REASON_DUPLICATE),
            )
            return

        verification_attempt.has_full_data = True
        verification_attempt.passport_encrypted_data = asym_encrypt(
            config.VERIFICATION_DATA_PUBLIC_KEY, response.text.encode("utf8")
        )
        verification_attempt.passport_date_of_birth = date.fromisoformat(json_data["date_of_birth"])
        verification_attempt.passport_sex = PassportSex[json_data["sex"].lower()]
        verification_attempt.status = StrongVerificationAttemptStatus.succeeded

        session.flush()

        strong_verification_completions_counter.inc()

        user = verification_attempt.user
        if verification_attempt.has_strong_verification(user):
            badge_id = "strong_verification"
            if session.execute(
                select(UserBadge).where(UserBadge.user_id == user.id, UserBadge.badge_id == badge_id)
            ).scalar_one_or_none():
                return

            user_add_badge(session, user.id, badge_id, do_notify=False)
            notify(
                session,
                user_id=verification_attempt.user_id,
                topic_action=NotificationTopicAction.verification__sv_success,
                key="",
            )
        else:
            notify(
                session,
                user_id=verification_attempt.user_id,
                topic_action=NotificationTopicAction.verification__sv_fail,
                key="",
                data=notification_data_pb2.VerificationSVFail(
                    reason=notification_data_pb2.SV_FAIL_REASON_WRONG_BIRTHDATE_OR_GENDER
                ),
            )


def send_activeness_probes(payload: empty_pb2.Empty) -> None:
    with session_scope() as session:
        ## Step 1: create new activeness probes for those who need it and don't have one (if enabled)

        if config.ACTIVENESS_PROBES_ENABLED:
            # current activeness probes
            subquery = select(ActivenessProbe.user_id).where(ActivenessProbe.responded == None).subquery()

            # users who we should send an activeness probe to
            new_probe_user_ids = (
                session.execute(
                    select(User.id)
                    .where(User.is_visible)
                    .where(User.hosting_status == HostingStatus.can_host)
                    .where(User.last_active < func.now() - ACTIVENESS_PROBE_INACTIVITY_PERIOD)
                    .where(User.id.not_in(select(subquery.c.user_id)))
                )
                .scalars()
                .all()
            )

            total_users = session.execute(select(func.count()).select_from(User).where(User.is_visible)).scalar_one()
            probes_today = session.execute(
                select(func.count())
                .select_from(ActivenessProbe)
                .where(func.now() - ActivenessProbe.probe_initiated < timedelta(hours=24))
            ).scalar_one()

            # send probes to max 2% of users per day
            max_probes_per_day = 0.02 * total_users
            max_probe_size = int(max(min(max_probes_per_day - probes_today, max_probes_per_day / 24), 1))

            if len(new_probe_user_ids) > max_probe_size:
                new_probe_user_ids = sample(new_probe_user_ids, max_probe_size)

            for user_id in new_probe_user_ids:
                session.add(ActivenessProbe(user_id=user_id))

            session.commit()

        ## Step 2: actually send out probe notifications
        for probe_number_minus_1, delay in enumerate(ACTIVENESS_PROBE_TIME_REMINDERS):
            probes = (
                session.execute(
                    select(ActivenessProbe)
                    .where(ActivenessProbe.notifications_sent == probe_number_minus_1)
                    .where(ActivenessProbe.probe_initiated + delay < func.now())
                    .where(ActivenessProbe.is_pending)
                )
                .scalars()
                .all()
            )

            for probe in probes:
                probe.notifications_sent = probe_number_minus_1 + 1
                context = make_notification_user_context(user_id=probe.user.id)
                notify(
                    session,
                    user_id=probe.user.id,
                    topic_action=NotificationTopicAction.activeness__probe,
                    key=str(probe.id),
                    data=notification_data_pb2.ActivenessProbe(
                        reminder_number=probe_number_minus_1 + 1,
                        deadline=Timestamp_from_datetime(probe.probe_initiated + ACTIVENESS_PROBE_EXPIRY_TIME),
                    ),
                )
                session.commit()

        ## Step 3: for those who haven't responded, mark them as failed
        expired_probes = (
            session.execute(
                select(ActivenessProbe)
                .where(ActivenessProbe.notifications_sent == len(ACTIVENESS_PROBE_TIME_REMINDERS))
                .where(ActivenessProbe.is_pending)
                .where(ActivenessProbe.probe_initiated + ACTIVENESS_PROBE_EXPIRY_TIME < func.now())
            )
            .scalars()
            .all()
        )

        for probe in expired_probes:
            probe.responded = now()
            probe.response = ActivenessProbeStatus.expired
            if probe.user.hosting_status == HostingStatus.can_host:
                probe.user.hosting_status = HostingStatus.maybe
            if probe.user.meetup_status == MeetupStatus.wants_to_meetup:
                probe.user.meetup_status = MeetupStatus.open_to_meetup
            record_hosting_meetup_status(session, probe.user, HostingMeetupStatusSource.activeness_probe_expired)
            session.commit()


def update_randomized_locations(payload: empty_pb2.Empty) -> None:
    """
    We generate for each user a randomized location as follows:
    - Start from a strong random seed (based on the SECRET env var and our key derivation function)
    - For each user, mix in the user_id for randomness
    - Generate a radius from [0.02, 0.1] degrees (about 2-10km)
    - Generate an angle from [0, 360]
    - Randomized location is then a distance `radius` away at an angle `angle` from `geom`
    """
    randomization_secret = get_secret(USER_LOCATION_RANDOMIZATION_NAME)

    def gen_randomized_coords(user_id: int, lat: float, lng: float) -> tuple[float, float]:
        radius_u = stable_secure_uniform(randomization_secret, seed=bytes(f"{user_id}|radius", "ascii"))
        angle_u = stable_secure_uniform(randomization_secret, seed=bytes(f"{user_id}|angle", "ascii"))
        radius = 0.02 + 0.08 * radius_u
        angle_rad = 2 * pi * angle_u
        offset_lng = radius * cos(angle_rad)
        offset_lat = radius * sin(angle_rad)
        return lat + offset_lat, lng + offset_lng

    user_updates: list[dict[str, Any]] = []

    with session_scope() as session:
        users_to_update = session.execute(select(User.id, User.geom).where(User.randomized_geom == None)).all()

        for user_id, geom in users_to_update:
            lat, lng = get_coordinates(geom)
            user_updates.append(
                {"id": user_id, "randomized_geom": create_coordinate(*gen_randomized_coords(user_id, lat, lng))}
            )

    with session_scope() as session:
        session.execute(update(User), user_updates)


def send_event_reminders(payload: empty_pb2.Empty) -> None:
    """
    Sends reminders for events that are 24 hours away to users who marked themselves as attending.
    """
    logger.info("Sending event reminder emails")

    with session_scope() as session:
        occurrences = (
            session.execute(
                select(EventOccurrence)
                .where(EventOccurrence.start_time <= now() + EVENT_REMINDER_TIMEDELTA)
                .where(EventOccurrence.start_time >= now())
                .where(~EventOccurrence.is_cancelled)
                .where(~EventOccurrence.is_deleted)
            )
            .scalars()
            .all()
        )

        for occurrence in occurrences:
            results = session.execute(
                select(User, EventOccurrenceAttendee)
                .join(EventOccurrenceAttendee, EventOccurrenceAttendee.user_id == User.id)
                .where(EventOccurrenceAttendee.occurrence_id == occurrence.id)
                .where(EventOccurrenceAttendee.reminder_sent == False)
                .where(User.is_visible)
                .where(~User.is_shadowed)
            ).all()

            for user, attendee in results:
                context = make_notification_user_context(user_id=user.id)

                notify(
                    session,
                    user_id=user.id,
                    topic_action=NotificationTopicAction.event__reminder,
                    key=str(occurrence.id),
                    data=notification_data_pb2.EventReminder(
                        event=event_to_pb(session, occurrence, context),
                        user=user_model_to_pb(user, session, context),
                    ),
                    moderation_state_id=occurrence.moderation_state_id,
                )

                attendee.reminder_sent = True
                session.commit()


def schedule_event_occurrences(payload: empty_pb2.Empty) -> None:
    """
    Schedules new occurrences for recurring events based on their recurrence rules.
    """
    logger.info("Scheduling recurring event occurrences")

    with session_scope() as session:
        recurrence_ids = (
            session.execute(
                select(EventRecurrence.id)
                .join(Event, Event.id == EventRecurrence.event_id)
                .join(User, User.id == Event.creator_user_id)
                .where(User.is_visible)
                .where(EventRecurrence.ends_on_date >= cast(func.timezone(EventRecurrence.timezone, now()), Date))
                .order_by(EventRecurrence.id)
            )
            .scalars()
            .all()
        )

    for recurrence_id in recurrence_ids:
        try:
            with session_scope() as session:
                recurrence = session.execute(
                    select(EventRecurrence).where(EventRecurrence.id == recurrence_id)
                ).scalar_one()
                _schedule_occurrences_for_recurrence(session, recurrence)
        except Exception as e:
            logger.exception(f"Failed to schedule occurrences for event recurrence {recurrence_id}")
            report_error(e)


def _schedule_occurrences_for_recurrence(session: Session, recurrence: EventRecurrence) -> None:
    timezone = ZoneInfo(recurrence.timezone)

    # All dates are local to the recurrence's timezone
    rrule = make_every_nth_week_rrule(
        start_date=recurrence.dtstart_date,
        n=recurrence.rrule_interval,
        end_date=recurrence.ends_on_date,
    )
    dates_to_schedule = schedule_occurrences(
        rrule=rrule,
        schedule_window=EVENT_RECURRENCE_SCHEDULE_WINDOW,
        min_occurrences=EVENT_RECURRENCE_MIN_SCHEDULED_OCCURRENCES,
        last_scheduled_date=recurrence.last_scheduled_date,
        today=today_in_timezone(recurrence.timezone),
    )

    organizer_user_ids = (
        session.execute(
            select(EventOrganizer.user_id)
            .join(User, User.id == EventOrganizer.user_id)
            .where(EventOrganizer.event_id == recurrence.event_id)
            .where(User.is_visible)
        )
        .scalars()
        .all()
    )

    for occurrence_date in dates_to_schedule:
        occurrence_start_datetime = datetime.combine(
            occurrence_date, recurrence.start_time, tzinfo=timezone
        ).astimezone(UTC)
        occurrence_end_datetime = datetime.combine(
            occurrence_date + timedelta(days=recurrence.day_delta), recurrence.end_time, tzinfo=timezone
        ).astimezone(UTC)

        thread = Thread()
        session.add(thread)
        session.flush()

        def create_occurrence(
            moderation_state_id: int,
            *,
            recurrence: EventRecurrence = recurrence,
            start_datetime: datetime = occurrence_start_datetime,
            end_datetime: datetime = occurrence_end_datetime,
            thread: Thread = thread,
        ) -> int:
            occurrence = EventOccurrence(
                event_id=recurrence.event_id,
                content=recurrence.content,
                geom=recurrence.geom,
                address=recurrence.address,
                timezone=recurrence.timezone,
                photo_key=recurrence.photo_key,
                during=TimestamptzRange(start_datetime, end_datetime),
                creator_user_id=recurrence.event.creator_user_id,
                moderation_state_id=moderation_state_id,
                thread_id=thread.id,
            )
            session.add(occurrence)
            session.flush()
            return occurrence.id

        moderation_state = create_moderation(
            session=session,
            object_type=ModerationObjectType.event_occurrence,
            object_id=create_occurrence,
            creator_user_id=recurrence.event.creator_user_id,
        )

        for organizer_user_id in organizer_user_ids:
            session.add(
                EventOccurrenceAttendee(
                    user_id=organizer_user_id,
                    occurrence_id=moderation_state.object_id,
                    attendee_status=AttendeeStatus.going,
                )
            )
        session.flush()

    if dates_to_schedule:
        recurrence.last_scheduled_date = dates_to_schedule[-1]


def check_expo_push_receipts(payload: empty_pb2.Empty) -> None:
    """
    Check Expo push receipts in batch and update delivery attempts.
    """
    MAX_ITERATIONS = 100  # Safety limit: 100 batches * 100 attempts = 10,000 max

    for iteration in range(MAX_ITERATIONS):
        with session_scope() as session:
            # Find all delivery attempts that need receipt checking
            # Wait 15 minutes per Expo's recommendation before checking receipts
            attempts = (
                session.execute(
                    select(PushNotificationDeliveryAttempt)
                    .where(PushNotificationDeliveryAttempt.expo_ticket_id != None)
                    .where(PushNotificationDeliveryAttempt.receipt_checked_at == None)
                    .where(PushNotificationDeliveryAttempt.time < now() - timedelta(minutes=15))
                    .where(PushNotificationDeliveryAttempt.time > now() - timedelta(hours=24))
                    .limit(100)
                )
                .scalars()
                .all()
            )

            if not attempts:
                logger.debug("No Expo receipts to check")
                return

            logger.info(f"Checking {len(attempts)} Expo push receipts")

            receipts = get_expo_push_receipts([not_none(attempt.expo_ticket_id) for attempt in attempts])

            for attempt in attempts:
                receipt = receipts.get(not_none(attempt.expo_ticket_id))

                # Always mark as checked to avoid infinite loops
                attempt.receipt_checked_at = now()

                if receipt is None:
                    # Receipt not found after 15min - likely expired (>24h) or never existed
                    # Per Expo docs: receipts should be available within 15 minutes
                    attempt.receipt_status = "not_found"
                    continue

                attempt.receipt_status = receipt.get("status")

                if receipt.get("status") == "error":
                    details = receipt.get("details", {})
                    error_code = details.get("error")
                    attempt.receipt_error_code = error_code

                    if error_code == "DeviceNotRegistered":
                        # Device token is no longer valid - disable the subscription
                        sub = session.execute(
                            select(PushNotificationSubscription).where(
                                PushNotificationSubscription.id == attempt.push_notification_subscription_id
                            )
                        ).scalar_one()

                        if sub.disabled_at > now():
                            sub.disabled_at = now()
                            logger.info(f"Disabled push sub {sub.id} due to DeviceNotRegistered in receipt")
                            push_notification_counter.labels(
                                platform="expo", outcome="permanent_subscription_failure_receipt"
                            ).inc()
                    else:
                        logger.warning(f"Expo receipt error for ticket {attempt.expo_ticket_id}: {error_code}")

    # If we get here, we've exhausted MAX_ITERATIONS without finishing
    raise RuntimeError(
        f"check_expo_push_receipts exceeded {MAX_ITERATIONS} iterations - "
        "there may be an unusually large backlog of receipts to check"
    )


def send_postal_verification_postcard(payload: jobs_pb2.SendPostalVerificationPostcardPayload) -> None:
    """
    Orders the postcard from MyPostcard and records it.

    MyPostcard charges for every order and has no way to spot a duplicate, so once we might have placed an order we
    never retry it: the attempt stays in sending and a person checks MyPostcard instead.
    """
    attempt_id = payload.postal_verification_attempt_id

    with session_scope() as session:
        attempt = session.execute(
            update(PostalVerificationAttempt)
            .where(PostalVerificationAttempt.id == attempt_id)
            .where(PostalVerificationAttempt.status == PostalVerificationStatus.in_progress)
            .values(status=PostalVerificationStatus.sending, postcard_order_started_at=func.now())
            .returning(PostalVerificationAttempt)
        ).scalar_one_or_none()

        if not attempt:
            existing = session.execute(
                select(PostalVerificationAttempt).where(PostalVerificationAttempt.id == attempt_id)
            ).scalar_one_or_none()
            if existing and existing.status == PostalVerificationStatus.sending:
                alert_postcards_need_review(
                    session, [existing], "an earlier run may have ordered it without recording it"
                )
            else:
                logger.warning(f"Postal verification attempt {attempt_id} not found or wrong state")
            return

        session.expunge(attempt)

    mypostcard_job_id: int | None = None
    if config.POSTAL_VERIFICATION_BYPASS_POST_AND_EMAIL_CODE_FOR_TESTING:
        with session_scope() as session:
            user_email = session.execute(select(User.email).where(User.id == attempt.user_id)).scalar_one()
            email_verification_code_instead_of_posting(
                session,
                recipient_email=user_email,
                recipient_name=attempt.recipient_name,
                address_line_1=attempt.address_line_1,
                address_line_2=attempt.address_line_2,
                city=attempt.city,
                state=attempt.state,
                postal_code=attempt.postal_code,
                country=attempt.country_code,
                verification_code=not_none(attempt.verification_code),
            )
    else:
        try:
            auth_token = authenticate()
        except Exception:
            # Nothing can have been ordered yet, so the job can safely run again
            with session_scope() as session:
                session.execute(
                    update(PostalVerificationAttempt)
                    .where(PostalVerificationAttempt.id == attempt_id)
                    .values(status=PostalVerificationStatus.in_progress, postcard_order_started_at=None)
                )
            raise

        try:
            mypostcard_job_id = send_postcard(
                auth_token=auth_token,
                recipient_name=attempt.recipient_name,
                address_line_1=attempt.address_line_1,
                address_line_2=attempt.address_line_2,
                city=attempt.city,
                state=attempt.state,
                postal_code=attempt.postal_code,
                country=attempt.country_code,
                verification_code=not_none(attempt.verification_code),
            )
        except AddressRejectedError as e:
            logger.info(f"MyPostcard rejected the address for attempt {attempt_id}: {e}")
            with session_scope() as session:
                session.execute(
                    update(PostalVerificationAttempt)
                    .where(PostalVerificationAttempt.id == attempt_id)
                    .values(
                        status=PostalVerificationStatus.failed,
                        fail_reason=PostalVerificationFailReason.address_rejected,
                    )
                )
                notify(
                    session,
                    user_id=attempt.user_id,
                    topic_action=NotificationTopicAction.postal_verification__failed,
                    key="",
                    data=notification_data_pb2.PostalVerificationFailed(
                        reason=notification_data_pb2.POSTAL_VERIFICATION_FAIL_REASON_ADDRESS_REJECTED
                    ),
                )
            return
        except Exception as e:
            report_error(e)
            with session_scope() as session:
                alert_postcards_need_review(
                    session, [attempt], f"ordering failed ({e!r}) but may still have gone through"
                )
            return

    # Recorded on its own so that nothing after it can roll back the record of a paid order
    with session_scope() as session:
        session.execute(
            update(PostalVerificationAttempt)
            .where(PostalVerificationAttempt.id == attempt_id)
            .values(
                mypostcard_job_id=mypostcard_job_id,
                status=PostalVerificationStatus.awaiting_verification,
                postcard_sent_at=func.now(),
            )
        )

    postcards_sent_counter.labels(country_code=attempt.country_code).inc()

    with session_scope() as session:
        log_event(
            make_background_user_context(attempt.user_id),
            session,
            "postcard.sent",
            {
                "attempt_id": attempt_id,
                "country": attempt.country_code,
                "city": attempt.city,
                "mypostcard_job_id": mypostcard_job_id,
            },
        )
        notify(
            session,
            user_id=attempt.user_id,
            topic_action=NotificationTopicAction.postal_verification__postcard_sent,
            key="",
            data=notification_data_pb2.PostalVerificationPostcardSent(city=attempt.city, country=attempt.country_code),
        )


def alert_stuck_postcards(payload: empty_pb2.Empty) -> None:
    """
    Daily reminder of postcards still stuck, since a one-off alert is easy to forget.
    """
    with session_scope() as session:
        stuck = (
            session.execute(
                select(PostalVerificationAttempt)
                .where(postcard_is_stuck())
                .order_by(PostalVerificationAttempt.address_confirmed_at)
            )
            .scalars()
            .all()
        )
        if stuck:
            alert_postcards_need_review(session, stuck, f"{len(stuck)} still unsent")


def check_mypostcard_jobs(payload: empty_pb2.Empty) -> None:
    """
    Checks that all MyPostcard jobs from the last week are tied to a postal verification attempt.
    """
    if config.POSTAL_VERIFICATION_BYPASS_POST_AND_EMAIL_CODE_FOR_TESTING:
        # Nothing to reconcile: we never placed any orders.
        return

    if not experimentation.get_global_boolean_value("postal_verification_enabled", default=False):
        return

    with session_scope() as session:
        mypostcard_job_ids = set(
            get_order_ids(
                date_from=(now() - timedelta(days=7)).date(),
                date_to=now().date(),
            )
        )

        known_job_ids = set(
            session.execute(
                select(PostalVerificationAttempt.mypostcard_job_id).where(
                    PostalVerificationAttempt.mypostcard_job_id.isnot(None),
                    PostalVerificationAttempt.created >= now() - timedelta(days=14),
                )
            )
            .scalars()
            .all()
        )

        orphaned = mypostcard_job_ids - known_job_ids
        if orphaned:
            report_message(
                f"Found {len(orphaned)} orphaned MyPostcard jobs not tied to any verification attempt: {orphaned}"
            )


class DatabaseInconsistencyError(Exception):
    """Raised when database consistency checks fail"""

    pass


def check_database_consistency(payload: empty_pb2.Empty) -> None:
    """
    Checks database consistency and raises an exception if any issues are found.
    """
    logger.info("Checking database consistency")
    errors = []

    with session_scope() as session:
        # Check that all users have a profile gallery
        users_without_gallery = session.execute(
            select(User.id, User.username).where(User.profile_gallery_id.is_(None))
        ).all()
        if users_without_gallery:
            errors.append(f"Users without profile gallery: {users_without_gallery}")

        # Check that all profile galleries point to their owner
        mismatched_galleries = session.execute(
            select(User.id, User.username, User.profile_gallery_id, PhotoGallery.owner_user_id)
            .join(PhotoGallery, User.profile_gallery_id == PhotoGallery.id)
            .where(User.profile_gallery_id.is_not(None))
            .where(PhotoGallery.owner_user_id != User.id)
        ).all()
        if mismatched_galleries:
            errors.append(f"Profile galleries with mismatched owner: {mismatched_galleries}")

        # === Moderation System Consistency Checks ===

        types_with_own_visibility = [
            entry.object_type for entry in get_moderated_models().values() if entry.has_own_visibility_mechanism
        ]

        # Check every ModerationState has at least one INITIAL_REVIEW queue item
        # Skip items with ID < 2000000 as they were created before this check was introduced
        states_without_initial_review = session.execute(
            select(ModerationState.id, ModerationState.object_type, ModerationState.object_id).where(
                ModerationState.id >= 2000000,
                ModerationState.object_type.not_in(types_with_own_visibility),
                ~exists(
                    select(1)
                    .where(ModerationQueueItem.moderation_state_id == ModerationState.id)
                    .where(ModerationQueueItem.trigger == ModerationTrigger.initial_review)
                ),
            )
        ).all()
        if states_without_initial_review:
            errors.append(f"ModerationStates without INITIAL_REVIEW queue item: {states_without_initial_review}")

        # Check states with their own visibility mechanism have no visibility and no INITIAL_REVIEW item
        states_with_spurious_visibility = session.execute(
            select(ModerationState.id, ModerationState.object_type, ModerationState.object_id).where(
                ModerationState.object_type.in_(types_with_own_visibility),
                or_(
                    ModerationState.visibility.is_not(None),
                    exists(
                        select(1)
                        .where(ModerationQueueItem.moderation_state_id == ModerationState.id)
                        .where(ModerationQueueItem.trigger == ModerationTrigger.initial_review)
                    ),
                ),
            )
        ).all()
        if states_with_spurious_visibility:
            errors.append(
                f"ModerationStates with a visibility or INITIAL_REVIEW item for an object type that has its own "
                f"visibility mechanism: {states_with_spurious_visibility}"
            )

        # Check every ModerationState has a CREATE log entry
        # Skip items with ID < 2000000 as they were created before this check was introduced
        states_without_create_log = session.execute(
            select(ModerationState.id, ModerationState.object_type, ModerationState.object_id).where(
                ModerationState.id >= 2000000,
                ~exists(
                    select(1)
                    .where(ModerationLog.moderation_state_id == ModerationState.id)
                    .where(ModerationLog.action == ModerationAction.create)
                ),
            )
        ).all()
        if states_without_create_log:
            errors.append(f"ModerationStates without CREATE log entry: {states_without_create_log}")

        # Check resolved queue items point to log entries for the same moderation state
        resolved_item_log_mismatches = session.execute(
            select(ModerationQueueItem.id, ModerationQueueItem.moderation_state_id, ModerationLog.moderation_state_id)
            .join(ModerationLog, ModerationQueueItem.resolved_by_log_id == ModerationLog.id)
            .where(ModerationQueueItem.resolved_by_log_id.is_not(None))
            .where(ModerationQueueItem.moderation_state_id != ModerationLog.moderation_state_id)
        ).all()
        if resolved_item_log_mismatches:
            errors.append(f"Resolved queue items with mismatched moderation_state_id: {resolved_item_log_mismatches}")

        # Check every HOST_REQUEST ModerationState has exactly one HostRequest pointing to it
        hr_states = (
            session.execute(
                select(ModerationState.id).where(ModerationState.object_type == ModerationObjectType.host_request)
            )
            .scalars()
            .all()
        )
        for state_id in hr_states:
            hr_count = session.execute(
                select(func.count()).where(HostRequest.moderation_state_id == state_id)
            ).scalar_one()
            if hr_count != 1:
                errors.append(f"ModerationState {state_id} (HOST_REQUEST) has {hr_count} HostRequests (expected 1)")

        # Check every GROUP_CHAT ModerationState has exactly one GroupChat pointing to it
        gc_states = (
            session.execute(
                select(ModerationState.id).where(ModerationState.object_type == ModerationObjectType.group_chat)
            )
            .scalars()
            .all()
        )
        for state_id in gc_states:
            gc_count = session.execute(
                select(func.count()).where(GroupChat.moderation_state_id == state_id)
            ).scalar_one()
            if gc_count != 1:
                errors.append(f"ModerationState {state_id} (GROUP_CHAT) has {gc_count} GroupChats (expected 1)")

        # Check ModerationState.object_id matches the actual object's ID
        hr_object_id_mismatches = session.execute(
            select(ModerationState.id, ModerationState.object_id, HostRequest.conversation_id)
            .join(HostRequest, HostRequest.moderation_state_id == ModerationState.id)
            .where(ModerationState.object_type == ModerationObjectType.host_request)
            .where(ModerationState.object_id != HostRequest.conversation_id)
        ).all()
        if hr_object_id_mismatches:
            errors.append(f"ModerationState object_id mismatch for HOST_REQUEST: {hr_object_id_mismatches}")

        gc_object_id_mismatches = session.execute(
            select(ModerationState.id, ModerationState.object_id, GroupChat.conversation_id)
            .join(GroupChat, GroupChat.moderation_state_id == ModerationState.id)
            .where(ModerationState.object_type == ModerationObjectType.group_chat)
            .where(ModerationState.object_id != GroupChat.conversation_id)
        ).all()
        if gc_object_id_mismatches:
            errors.append(f"ModerationState object_id mismatch for GROUP_CHAT: {gc_object_id_mismatches}")

        # Check reverse mapping: HostRequest's moderation_state points to correct ModerationState
        hr_reverse_mismatches = session.execute(
            select(
                HostRequest.conversation_id,
                HostRequest.moderation_state_id,
                ModerationState.object_type,
                ModerationState.object_id,
            )
            .join(ModerationState, HostRequest.moderation_state_id == ModerationState.id)
            .where(
                (ModerationState.object_type != ModerationObjectType.host_request)
                | (ModerationState.object_id != HostRequest.conversation_id)
            )
        ).all()
        if hr_reverse_mismatches:
            errors.append(f"HostRequest points to ModerationState with wrong type/object_id: {hr_reverse_mismatches}")

        # Check reverse mapping: GroupChat's moderation_state points to correct ModerationState
        gc_reverse_mismatches = session.execute(
            select(
                GroupChat.conversation_id,
                GroupChat.moderation_state_id,
                ModerationState.object_type,
                ModerationState.object_id,
            )
            .join(ModerationState, GroupChat.moderation_state_id == ModerationState.id)
            .where(
                (ModerationState.object_type != ModerationObjectType.group_chat)
                | (ModerationState.object_id != GroupChat.conversation_id)
            )
        ).all()
        if gc_reverse_mismatches:
            errors.append(f"GroupChat points to ModerationState with wrong type/object_id: {gc_reverse_mismatches}")

        # Ensure auto-approve deadlines aren't being exceeded by a significant margin
        # The auto-approver runs every 15s, so allow 5 minutes grace before alerting
        if config.MODERATION_AUTO_APPROVE_DEADLINE_SECONDS > 0:
            due = auto_approve_due_queue_items(now() - timedelta(minutes=5))
            stale_initial_review_items = session.execute(
                select(due.c.id, due.c.moderation_state_id, due.c.time_created)
            ).all()
            if stale_initial_review_items:
                errors.append(
                    f"INITIAL_REVIEW items exceeding auto-approve deadline by >5min: {stale_initial_review_items}"
                )

    if errors:
        raise DatabaseInconsistencyError("\n".join(errors))


def auto_approve_moderation_queue(payload: empty_pb2.Empty) -> None:
    """
    Dead man's switch: approves still-shadowed content to VISIBLE once its unresolved INITIAL_REVIEW item is older
    than the author's auto-approve deadline, then re-flags it as a high-priority MACHINE_FLAG superseding only the
    INITIAL_REVIEW item. The switch only fires when moderators are behind, so every auto-approved item stays in the
    queue for a human to check. Other open flags are untouched, and content already actioned by moderators is left
    alone.
    """
    if config.MODERATION_AUTO_APPROVE_DEADLINE_SECONDS <= 0:
        return

    with session_scope() as session:
        ctx = make_background_user_context(user_id=config.MODERATION_BOT_USER_ID)

        due = auto_approve_due_queue_items(now())
        items = session.execute(
            select(due.c.id, due.c.moderation_state_id, due.c.deadline).order_by(due.c.time_created).limit(100)
        ).all()

        if not items:
            return

        logger.info(f"Auto-approving {len(items)} moderation queue items")
        for queue_item_id, moderation_state_id, deadline in items:
            reason = f"Auto-approved: moderation deadline of {deadline} seconds exceeded."
            Moderation().ModerateContent(
                request=moderation_pb2.ModerateContentReq(
                    moderation_state_id=moderation_state_id,
                    action=moderation_pb2.MODERATION_ACTION_APPROVE,
                    visibility=moderation_pb2.MODERATION_VISIBILITY_VISIBLE,
                    reason=reason,
                    clear_flags=False,
                ),
                context=ctx,
                session=session,
            )
            Moderation().ModerateContent(
                request=moderation_pb2.ModerateContentReq(
                    moderation_state_id=moderation_state_id,
                    action=moderation_pb2.MODERATION_ACTION_FLAG,
                    trigger=moderation_pb2.MODERATION_TRIGGER_MACHINE_FLAG,
                    priority=MODERATION_AUTO_APPROVE_FLAG_PRIORITY,
                    reason=reason,
                    supersede_queue_item_id=queue_item_id,
                ),
                context=ctx,
                session=session,
            )
        moderation_auto_approved_counter.inc(len(items))
