import html
import json
import re
from datetime import UTC, date, datetime, timedelta
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlparse

import grpc
import pytest
from google.protobuf import empty_pb2, timestamp_pb2
from sqlalchemy import select, update

from couchers import urls
from couchers.config import config
from couchers.constants import DATETIME_INFINITY
from couchers.context import make_background_user_context
from couchers.crypto import b64decode
from couchers.db import session_scope
from couchers.helpers.year_recap import recap_year
from couchers.jobs.handlers import check_expo_push_receipts
from couchers.jobs.worker import process_job
from couchers.models import (
    BackgroundJob,
    Conversation,
    DeviceType,
    HostingStatus,
    HostRequest,
    HostRequestStatus,
    MeetupStatus,
    Message,
    MessageType,
    ModerationObjectType,
    ModerationState,
    ModerationVisibility,
    Notification,
    NotificationDelivery,
    NotificationDeliveryType,
    NotificationTopicAction,
    PushNotificationDeliveryAttempt,
    PushNotificationDeliveryOutcome,
    PushNotificationPlatform,
    PushNotificationSubscription,
    StayProposalKind,
    User,
    UserActivity,
    UserBadge,
    YearRecapSnapshot,
)
from couchers.models.logging import EventLog
from couchers.moderation.utils import create_moderation
from couchers.notifications.background import handle_notification
from couchers.notifications.expo_api import get_expo_push_receipts
from couchers.notifications.notify import PendingNotification, notify, notify_many
from couchers.notifications.push import add_notification_id_to_url
from couchers.notifications.send_raw_push_notification import PushNotificationError, send_raw_push_notification_v2
from couchers.notifications.settings import get_topic_actions_by_delivery_type, reset_preference
from couchers.notifications.web_push_api import decode_key, send_web_push
from couchers.proto import (
    api_pb2,
    auth_pb2,
    editor_pb2,
    events_pb2,
    moderation_pb2,
    notification_data_pb2,
    notifications_pb2,
)
from couchers.proto.internal import jobs_pb2, unsubscribe_pb2
from couchers.servicers.api import user_model_to_pb
from couchers.utils import create_coordinate, now
from tests.fixtures.api import conversations as conversations_api
from tests.fixtures.api import notifications as notifications_api
from tests.fixtures.db import generate_user, make_volunteer
from tests.fixtures.feature_flags import FeatureFlags
from tests.fixtures.misc import EmailCollector, Moderator, PushCollector, process_jobs
from tests.fixtures.rpc_errors import expect_rpc_error
from tests.fixtures.sessions import (
    api_session,
    auth_api_session,
    real_editor_session,
)


@pytest.mark.parametrize("enabled", [True, False])
def test_SetNotificationSettings_preferences_respected_editable(db, enabled):
    user, token = generate_user()

    # enable a notification type and check it gets delivered
    topic_action = NotificationTopicAction.badge__add

    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="push",
                enabled=enabled,
            )
        ],
    )

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer for Couchers.org",
            ),
        )

    process_job()

    with session_scope() as session:
        deliv = session.execute(
            select(NotificationDelivery)
            .join(Notification, Notification.id == NotificationDelivery.notification_id)
            .where(Notification.user_id == user.id)
            .where(Notification.topic_action == topic_action)
            .where(NotificationDelivery.delivery_type == NotificationDeliveryType.push)
        ).scalar_one_or_none()

        if enabled:
            assert deliv is not None
        else:
            assert deliv is None


def test_SetNotificationSettings_preferences_not_editable(db):
    user, token = generate_user()

    # enable a notification type and check it gets delivered
    topic_action = NotificationTopicAction.password_reset__start

    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION,
        "That notification preference is not user editable.",
    ):
        notifications_api.set_notification_settings(
            token=token,
            preferences=[
                notifications_pb2.SingleNotificationPreference(
                    topic=topic_action.topic,
                    action=topic_action.action,
                    delivery_method="push",
                    enabled=False,
                )
            ],
        )


def test_unsubscribe(db, email_collector: EmailCollector):
    # this is the ugliest test i've written

    user, token = generate_user()

    topic_action = NotificationTopicAction.badge__add

    # first enable email notifs
    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method=method,
                enabled=enabled,
            )
            for method, enabled in [("email", True), ("digest", False), ("push", False)]
        ],
    )

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer for Couchers.org",
            ),
        )

    email = email_collector.pop_for_recipient(user.email, last=True)

    # very ugly
    # http://localhost:3000/quick-link?payload=CAEiGAoOZnJpZW5kX3JlcXVlc3QSBmFjY2VwdA==&sig=BQdk024NTATm8zlR0krSXTBhP5U9TlFv7VhJeIHZtUg=
    for link in re.findall(r'<a href="(.*?)"', email.html):
        if "payload" not in link:
            continue
        print(link)
        url_parts = urlparse(html.unescape(link))
        params = parse_qs(url_parts.query)
        print(params["payload"][0])
        payload = unsubscribe_pb2.UnsubscribePayload.FromString(b64decode(params["payload"][0]))
        if payload.HasField("topic_action"):
            with auth_api_session() as (auth_api, metadata_interceptor):
                assert (
                    auth_api.Unsubscribe(
                        auth_pb2.UnsubscribeReq(
                            payload=b64decode(params["payload"][0]),
                            sig=b64decode(params["sig"][0]),
                        )
                    ).response
                    == "You've been unsubscribed from email notifications of that type."
                )
            break
    else:
        raise Exception("Didn't find link")

    res = notifications_api.get_notification_settings(token=token)

    for group in res.groups:
        for topic in group.topics:
            for item in topic.items:
                if topic == topic_action.topic and item == topic_action.action:
                    assert not item.email

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer for Couchers.org",
            ),
        )

    assert email_collector.count_for_recipient(user.email) == 0


def test_unsubscribe_do_not_email(db, email_collector: EmailCollector):
    moderator = Moderator()
    user, token = generate_user()

    _, token2 = generate_user(complete_profile=True)
    with api_session(token2) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=user.id))
        res = api.ListFriendRequests(empty_pb2.Empty())
        fr_id = res.sent[0].friend_request_id

    # Moderator approves the friend request, which triggers the notification email
    moderator.approve_friend_request(fr_id)

    email = email_collector.pop_for_recipient(user.email, last=True)
    assert email.recipient == user.email
    # very ugly
    # http://localhost:3000/quick-link?payload=CAEiGAoOZnJpZW5kX3JlcXVlc3QSBmFjY2VwdA==&sig=BQdk024NTATm8zlR0krSXTBhP5U9TlFv7VhJeIHZtUg=
    for link in re.findall(r'<a href="(.*?)"', email.html):
        if "payload" not in link:
            continue
        print(link)
        url_parts = urlparse(html.unescape(link))
        params = parse_qs(url_parts.query)
        print(params["payload"][0])
        payload = unsubscribe_pb2.UnsubscribePayload.FromString(b64decode(params["payload"][0]))
        if payload.HasField("do_not_email"):
            with auth_api_session() as (auth_api, metadata_interceptor):
                assert (
                    auth_api.Unsubscribe(
                        auth_pb2.UnsubscribeReq(
                            payload=b64decode(params["payload"][0]),
                            sig=b64decode(params["sig"][0]),
                        )
                    ).response
                    == "You will not receive any non-security emails, and your hosting status has been turned off. You may still receive the newsletter, and need to unsubscribe from it separately."
                )
            break
    else:
        raise Exception("Didn't find link")

    _, token3 = generate_user(complete_profile=True)
    with api_session(token3) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=user.id))
        res = api.ListFriendRequests(empty_pb2.Empty())
        fr_id3 = res.sent[0].friend_request_id

    # Approving this friend request should NOT send an email since user has do_not_email set
    moderator.approve_friend_request(fr_id3)

    assert email_collector.count_for_recipient(user.email) == 0

    with session_scope() as session:
        user_ = session.execute(select(User).where(User.id == user.id)).scalar_one()
        assert user_.do_not_email


def test_get_do_not_email(db):
    _, token = generate_user()

    with session_scope() as session:
        user = session.execute(select(User)).scalar_one()
        user.do_not_email = False

    res = notifications_api.get_notification_settings(token=token)
    assert not res.do_not_email_enabled

    with session_scope() as session:
        user = session.execute(select(User)).scalar_one()
        user.do_not_email = True
        user.hosting_status = HostingStatus.cant_host
        user.meetup_status = MeetupStatus.does_not_want_to_meetup

    res = notifications_api.get_notification_settings(token=token)
    assert res.do_not_email_enabled


def test_set_do_not_email(db):
    _, token = generate_user()

    with session_scope() as session:
        user = session.execute(select(User)).scalar_one()
        user.do_not_email = False
        user.hosting_status = HostingStatus.can_host
        user.meetup_status = MeetupStatus.wants_to_meetup

    notifications_api.set_notification_settings(token=token, enable_do_not_email=False)

    with session_scope() as session:
        user = session.execute(select(User)).scalar_one()
        assert not user.do_not_email

    notifications_api.set_notification_settings(token=token, enable_do_not_email=True)

    with session_scope() as session:
        user = session.execute(select(User)).scalar_one()
        assert user.do_not_email
        assert user.hosting_status == HostingStatus.cant_host
        assert user.meetup_status == MeetupStatus.does_not_want_to_meetup

    notifications_api.set_notification_settings(token=token, enable_do_not_email=False)

    with session_scope() as session:
        user = session.execute(select(User)).scalar_one()
        assert not user.do_not_email


def test_set_preference_keeps_do_not_email(db):
    _, token = generate_user()

    notifications_api.set_notification_settings(token=token, enable_do_not_email=True)

    topic_action = NotificationTopicAction.badge__add
    res = notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="push",
                enabled=False,
            )
        ],
    )
    assert res.do_not_email_enabled

    with session_scope() as session:
        user = session.execute(select(User)).scalar_one()
        assert user.do_not_email


def test_list_notifications(db, push_collector: PushCollector):
    moderator = Moderator()
    recipient_user, recipient_token = generate_user()
    sender_user, sender_token = generate_user()

    with api_session(sender_token) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=recipient_user.id))
        res = api.ListFriendRequests(empty_pb2.Empty())
        fr_id = res.sent[0].friend_request_id

    # Moderator approves the friend request so the notification is sent
    moderator.approve_friend_request(fr_id)

    res = notifications_api.list_notifications(token=recipient_token)
    assert len(res.notifications) == 1

    n = res.notifications[0]

    assert n.topic == "friend_request"
    assert n.action == "create"
    assert n.key == str(sender_user.id)
    assert n.title == f"Friend request from {sender_user.name}"
    assert n.body == f"{sender_user.name} wants to be your friend."
    assert n.icon.startswith("http://localhost:5001/img/thumbnail/")
    assert n.url == f"http://localhost:3000/connections/friends/?from={sender_user.id}"

    group_chat_id = conversations_api.create_group_chat(
        token=sender_token, recipient_user_ids=[recipient_user.id], approve_by=moderator
    ).group_chat_id
    for i in range(17):
        conversations_api.send_message(token=sender_token, group_chat_id=group_chat_id, text=f"Test message {i}")

    process_jobs()

    all_notifs: list[notifications_pb2.Notification] = []
    page_token = None
    for _ in range(100):
        res = notifications_api.list_notifications(token=recipient_token, page_size=5, page_token=page_token)
        assert len(res.notifications) == 5 or not res.next_page_token
        all_notifs += res.notifications
        page_token = res.next_page_token
        if not page_token:
            break

    bodys = [f"Test message {16 - i}" for i in range(17)] + [f"{sender_user.name} wants to be your friend."]
    assert bodys == [n.body for n in all_notifs]


def test_notifications_seen(db, push_collector: PushCollector):
    moderator = Moderator()
    recipient_user, recipient_token = generate_user()
    user2, token2 = generate_user()
    user3, token3 = generate_user()
    user4, token4 = generate_user()

    with api_session(token2) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=recipient_user.id))
        res = api.ListFriendRequests(empty_pb2.Empty())
        fr_id2 = res.sent[0].friend_request_id

    with api_session(token3) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=recipient_user.id))
        res = api.ListFriendRequests(empty_pb2.Empty())
        fr_id3 = res.sent[0].friend_request_id

    # Moderator approves the friend requests so notifications are sent
    moderator.approve_friend_request(fr_id2)
    moderator.approve_friend_request(fr_id3)

    with api_session(recipient_token) as api:
        res = notifications_api.list_notifications(token=recipient_token)
        assert len(res.notifications) == 2
        assert [n.is_seen for n in res.notifications] == [False, False]
        notification_ids = [n.notification_id for n in res.notifications]
        # should be listed desc time
        assert notification_ids[0] > notification_ids[1]

        assert api.Ping(api_pb2.PingReq()).unseen_notification_count == 2

    with api_session(token4) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=recipient_user.id))
        res = api.ListFriendRequests(empty_pb2.Empty())
        fr_id4 = res.sent[0].friend_request_id

    # Moderator approves the friend request so notification is sent
    moderator.approve_friend_request(fr_id4)

    with api_session(recipient_token) as api:
        # mark everything before just the last one as seen (pretend we didn't load the last one yet in the api)
        notifications_api.mark_all_notifications_seen(token=recipient_token, latest_notification_id=notification_ids[0])

        # last one is still unseen
        assert api.Ping(api_pb2.PingReq()).unseen_notification_count == 1

        # mark the first one unseen
        notifications_api.mark_notification_seen(
            token=recipient_token, notification_id=notification_ids[1], set_seen=False
        )
        assert api.Ping(api_pb2.PingReq()).unseen_notification_count == 2

        # mark the last one seen
        res = notifications_api.list_notifications(token=recipient_token)
        assert len(res.notifications) == 3
        assert [n.is_seen for n in res.notifications] == [False, True, False]
        notification_ids2 = [n.notification_id for n in res.notifications]

        assert api.Ping(api_pb2.PingReq()).unseen_notification_count == 2

        notifications_api.mark_notification_seen(
            token=recipient_token, notification_id=notification_ids2[0], set_seen=True
        )

        res = notifications_api.list_notifications(token=recipient_token)
        assert len(res.notifications) == 3
        assert [n.is_seen for n in res.notifications] == [True, True, False]

        assert api.Ping(api_pb2.PingReq()).unseen_notification_count == 1

    with session_scope() as session:
        events = session.execute(
            select(EventLog).where(EventLog.event_type.startswith("notifications.marked_")).order_by(EventLog.id)
        ).scalars()
        assert [(e.event_type, e.user_id, e.properties) for e in events] == [
            ("notifications.marked_all_seen", recipient_user.id, {"latest_notification_id": notification_ids[0]}),
            (
                "notifications.marked_unseen",
                recipient_user.id,
                {"notification_id": notification_ids[1], "was_seen": True},
            ),
            (
                "notifications.marked_seen",
                recipient_user.id,
                {"notification_id": notification_ids2[0], "was_seen": False},
            ),
        ]


@pytest.mark.parametrize(
    "url,expected",
    [
        ("http://localhost:3000/messages/1", "http://localhost:3000/messages/1?zn=7"),
        (
            "http://localhost:3000/connections/friends/?from=5",
            "http://localhost:3000/connections/friends/?from=5&zn=7",
        ),
        ("http://localhost:3000/event/1#comments", "http://localhost:3000/event/1?zn=7#comments"),
        ("https://example.com/receipt", "https://example.com/receipt"),
    ],
)
def test_add_notification_id_to_url(url, expected):
    assert add_notification_id_to_url(url, 7) == expected


@pytest.mark.parametrize("enabled", [True, False])
def test_push_action_url_gets_notification_id(db, push_collector: PushCollector, feature_flags: FeatureFlags, enabled):
    moderator = Moderator()
    feature_flags.set("email_zz_links_enabled", enabled)
    user, token = generate_user()
    other_user, other_token = generate_user(complete_profile=True)

    with api_session(other_token) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=user.id))
        fr_id = api.ListFriendRequests(empty_pb2.Empty()).sent[0].friend_request_id
    moderator.approve_friend_request(fr_id)

    push = push_collector.pop_for_user(user.id, last=True)
    url = f"http://localhost:3000/connections/friends/?from={other_user.id}"
    if enabled:
        notification_id = notifications_api.list_notifications(token=token).notifications[0].notification_id
        assert push.content.action_url == f"{url}&zn={notification_id}"
    else:
        assert push.content.action_url == url


def test_unseen_notification_count_excludes_ums_hidden(db):
    moderator = Moderator()
    recipient_user, recipient_token = generate_user()
    sender_user, sender_token = generate_user()

    with api_session(sender_token) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=recipient_user.id))
        res = api.ListFriendRequests(empty_pb2.Empty())
        fr_id = res.sent[0].friend_request_id

    # Before moderation the friend request is shadowed, so the resulting notification
    # is not visible to the recipient and must not contribute to their unseen count.
    with api_session(recipient_token) as api:
        assert api.Ping(api_pb2.PingReq()).unseen_notification_count == 0

    moderator.approve_friend_request(fr_id)

    with api_session(recipient_token) as api:
        assert api.Ping(api_pb2.PingReq()).unseen_notification_count == 1


@pytest.mark.parametrize(
    "visibility,author_sees,other_sees",
    [
        (moderation_pb2.MODERATION_VISIBILITY_VISIBLE, 1, 1),
        (moderation_pb2.MODERATION_VISIBILITY_UNLISTED, 1, 1),
        (moderation_pb2.MODERATION_VISIBILITY_SHADOWED, 1, 0),
        (moderation_pb2.MODERATION_VISIBILITY_HIDDEN, 0, 0),
    ],
)
def test_notifications_follow_the_visibility_of_their_content(db, visibility, author_sees, other_sees):
    moderator = Moderator()
    author, author_token = generate_user()
    other, other_token = generate_user()
    sender, sender_token = generate_user()

    group_chat_id = conversations_api.create_group_chat(
        token=author_token, recipient_user_ids=[other.id, sender.id], approve_by=moderator
    ).group_chat_id

    conversations_api.send_message(token=sender_token, group_chat_id=group_chat_id, text="Test message")

    process_jobs()

    moderator.set_group_chat_visibility(group_chat_id, visibility)

    for token, expected in [(author_token, author_sees), (other_token, other_sees)]:
        with api_session(token) as api:
            assert api.Ping(api_pb2.PingReq()).unseen_notification_count == expected
        res = notifications_api.list_notifications(token=token)
        assert len(res.notifications) == expected


def test_GetVapidPublicKey(db):
    _, token = generate_user()

    assert (
        notifications_api.get_vapid_public_key(token=token).vapid_public_key
        == "BApMo2tGuon07jv-pEaAKZmVo6E_d4HfcdDeV6wx2k9wV8EovJ0ve00bdLzZm9fizDrGZXRYJFqCcRJUfBcgA0A"
    )


def test_RegisterPushNotificationSubscription(db):
    _, token = generate_user()

    subscription_info = {
        "endpoint": "https://updates.push.services.mozilla.com/wpush/v2/gAAAAABmW2_iYKVyZRJPhAhktbkXd6Bc8zjIUvtVi5diYL7ZYn8FHka94kIdF46Mp8DwCDWlACnbKOEo97ikaa7JYowGLiGz3qsWL7Vo19LaV4I71mUDUOIKxWIsfp_kM77MlRJQKDUddv-sYyiffOyg63d1lnc_BMIyLXt69T5SEpfnfWTNb6I",
        "expirationTime": None,
        "keys": {
            "auth": "TnuEJ1OdfEkf6HKcUovl0Q",
            "p256dh": "BK7Rp8og3eFJPqm0ofR8F-l2mtNCCCWYo6f_5kSs8jPEFiKetnZHNOglvC6IrgU9vHmgFHlG7gHGtB1HM599sy0",
        },
    }

    notifications_api.register_push_notification_subscription(
        token=token,
        full_subscription_json=json.dumps(subscription_info),
    )


def test_RegisterPushNotificationSubscription_invalid_endpoint(db):
    _, token = generate_user()

    subscription_info = {
        "endpoint": "https://permanently-removed.invalid/some-id",
        "expirationTime": None,
        "keys": {
            "auth": "TnuEJ1OdfEkf6HKcUovl0Q",
            "p256dh": "BK7Rp8og3eFJPqm0ofR8F-l2mtNCCCWYo6f_5kSs8jPEFiKetnZHNOglvC6IrgU9vHmgFHlG7gHGtB1HM599sy0",
        },
    }

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        notifications_api.register_push_notification_subscription(
            token=token,
            full_subscription_json=json.dumps(subscription_info),
        )


def test_SendTestPushNotification(db, push_collector: PushCollector):
    user, token = generate_user()

    notifications_api.send_test_push_notification(token=token)

    assert push_collector.count_for_user(user.id) == 1
    push = push_collector.pop_for_user(user.id, last=True)
    assert push.content.title == "Push notifications test"
    assert push.content.body == "If you see this, then it's working :)"


def test_SendBlogPostNotification(db, email_collector: EmailCollector, push_collector: PushCollector):
    super_user, super_token = generate_user(is_superuser=True)

    default_user, default_token = generate_user()
    # enabled email
    email_enabled_user, email_enabled_token = generate_user()
    # disabled push
    push_disabled_user, push_disabled_token = generate_user()

    topic_action = NotificationTopicAction.general__new_blog_post

    notifications_api.set_notification_settings(
        token=email_enabled_token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="email",
                enabled=True,
            )
        ],
    )

    notifications_api.set_notification_settings(
        token=push_disabled_token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="push",
                enabled=False,
            )
        ],
    )

    with real_editor_session(super_token) as editor_api:
        editor_api.SendBlogPostNotification(
            editor_pb2.SendBlogPostNotificationReq(
                title="Couchers.org v0.9.9 Release Notes",
                blurb="Read about last major updates before v1!",
                url="https://couchers.org/blog/2025/05/11/v0.9.9-release",
            )
        )

    email = email_collector.pop_for_recipient(email_enabled_user.email, last=True)
    assert email.recipient == email_enabled_user.email
    assert "Couchers.org v0.9.9 Release Notes" in email.html
    assert "Couchers.org v0.9.9 Release Notes" in email.plain
    assert "Read about last major updates before v1!" in email.html
    assert "Read about last major updates before v1!" in email.plain
    assert "https://couchers.org/blog/2025/05/11/v0.9.9-release" in email.html
    assert "https://couchers.org/blog/2025/05/11/v0.9.9-release" in email.plain

    push = push_collector.pop_for_user(default_user.id, last=True)
    assert push.content.title == "New blog post: Couchers.org v0.9.9 Release Notes"
    assert push.content.body == "Read about last major updates before v1!"
    assert push.content.action_url == "https://couchers.org/blog/2025/05/11/v0.9.9-release"

    push = push_collector.pop_for_user(email_enabled_user.id, last=True)
    assert push.content.title == "New blog post: Couchers.org v0.9.9 Release Notes"
    assert push.content.body == "Read about last major updates before v1!"
    assert push.content.action_url == "https://couchers.org/blog/2025/05/11/v0.9.9-release"

    assert push_collector.count_for_user(push_disabled_user.id) == 0


def _send_patron_feature(super_token: str, test_user_ids: list[int] | None = None) -> None:
    with real_editor_session(super_token) as editor_api:
        editor_api.SendPatronFeatureNotification(
            editor_pb2.SendPatronFeatureNotificationReq(
                feature_name="Public trips",
                description="Post your trip so local hosts can invite you.",
                url="https://couchers.org/communities",
                push_summary="Browse travelers coming your way and offer to host.",
                test_user_ids=test_user_ids or [],
            )
        )


def test_SendPatronFeatureNotification(db, email_collector: EmailCollector, push_collector: PushCollector):
    _, super_token = generate_user(is_superuser=True)
    patron, _ = generate_user()
    tester, _ = generate_user()
    member, _ = generate_user()
    with session_scope() as session:
        session.add(UserBadge(user_id=patron.id, badge_id="patron"))

    # a test send only reaches the members listed, Patrons or not
    _send_patron_feature(super_token, test_user_ids=[tester.id])
    assert push_collector.count_for_user(patron.id) == 0
    push = push_collector.pop_for_user(tester.id, last=True)
    assert push.content.title == "Patrons early access: Public trips"
    assert push.content.body == "Browse travelers coming your way and offer to host."
    assert push.content.action_url == "https://couchers.org/communities"
    email_collector.pop_for_recipient(tester.email, last=True)

    _send_patron_feature(super_token)
    email = email_collector.pop_for_recipient(patron.email, last=True)
    assert email.subject.endswith("Early access for Patrons: Public trips")
    assert "Post your trip so local hosts can invite you." in email.plain
    assert "https://couchers.org/communities" in email.plain
    assert push_collector.count_for_user(patron.id) == 1
    assert push_collector.count_for_user(member.id) == 0
    # the tester already had it
    assert push_collector.count_for_user(tester.id) == 0

    # sending the same feature again tells no one twice
    _send_patron_feature(super_token)
    assert push_collector.count_for_user(patron.id) == 1
    assert email_collector.count_for_recipient(patron.email) == 0


@pytest.mark.parametrize(
    "feature_name, description, url, push_summary",
    [
        ("", "Post your trip.", "https://couchers.org/communities", "Try it."),
        ("Public trips", "x" * 1001, "https://couchers.org/communities", "Try it."),
        ("Public trips", "Post your trip.", "", "Try it."),
        ("Public trips", "Post your trip.", "https://couchers.org/communities", ""),
        ("Public trips", "Post your trip.", "https://couchers.org/communities", "x" * 101),
    ],
)
def test_SendPatronFeatureNotification_invalid(db, feature_name: str, description: str, url: str, push_summary: str):
    _, super_token = generate_user(is_superuser=True)
    with real_editor_session(super_token) as editor_api:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
            editor_api.SendPatronFeatureNotification(
                editor_pb2.SendPatronFeatureNotificationReq(
                    feature_name=feature_name, description=description, url=url, push_summary=push_summary
                )
            )


def _add_stay(
    *,
    surfer_user_id: int,
    host_user_id: int,
    from_date: date,
    nights: int = 2,
    location: tuple[float, float] = (51.51, -0.13),
    city: str = "London",
    status: HostRequestStatus = HostRequestStatus.confirmed,
    requested_days_ahead: int = 30,
) -> None:
    with session_scope() as session:
        conversation = Conversation()
        session.add(conversation)
        session.flush()
        conversation.created = datetime.combine(from_date, datetime.min.time(), UTC) - timedelta(
            days=requested_days_ahead
        )
        session.add(
            Message(
                conversation_id=conversation.id,
                author_id=surfer_user_id,
                text="Hi, I'm requesting to be hosted.",
                message_type=MessageType.text,
            )
        )
        moderation_state = create_moderation(
            session, ModerationObjectType.host_request, conversation.id, surfer_user_id
        )
        session.execute(
            update(ModerationState)
            .where(ModerationState.id == moderation_state.id)
            .values(visibility=ModerationVisibility.visible)
        )
        session.add(
            HostRequest(
                conversation_id=conversation.id,
                initiator_user_id=surfer_user_id,
                recipient_user_id=host_user_id,
                proposal_kind=StayProposalKind.request,
                from_date=from_date,
                to_date=from_date + timedelta(days=nights),
                status=status,
                hosting_city=city,
                hosting_location=create_coordinate(*location),
                hosting_radius=10,
                moderation_state_id=moderation_state.id,
            )
        )


def _save_recaps(user_ids: list[int]) -> None:
    with session_scope() as session:
        for user_id in user_ids:
            session.add(YearRecapSnapshot(user_id=user_id, year=recap_year(), computed=now(), version=1, data=b""))


def _add_push_device(user_id: int) -> None:
    with session_scope() as session:
        session.add(
            PushNotificationSubscription(
                user_id=user_id,
                platform=PushNotificationPlatform.expo,
                token=f"ExponentPushToken[user{user_id}]",
                device_type=DeviceType.ios,
            )
        )


def _used_the_site_this_year(user_id: int) -> None:
    with session_scope() as session:
        session.add(UserActivity(user_id=user_id, period=datetime(recap_year(), 6, 1, tzinfo=UTC)))


def test_SendYearRecapNotification(
    db, email_collector: EmailCollector, push_collector: PushCollector, feature_flags: FeatureFlags
):
    _, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()
    _add_push_device(user.id)
    _used_the_site_this_year(user.id)
    no_push_user, _ = generate_user()
    _used_the_site_this_year(no_push_user.id)
    email_off_user, email_off_token = generate_user()
    inactive_user, _ = generate_user()
    _add_push_device(inactive_user.id)
    volunteer, _ = generate_user()
    with session_scope() as session:
        session.add(make_volunteer(user_id=volunteer.id, role="Tester", started_volunteering=date(2020, 6, 1)))
    lapsed_host, _ = generate_user()
    _add_stay(surfer_user_id=volunteer.id, host_user_id=lapsed_host.id, from_date=date(2024, 3, 10))
    without_recap, _ = generate_user()
    _add_push_device(without_recap.id)
    _save_recaps(
        [
            user.id,
            no_push_user.id,
            email_off_user.id,
            inactive_user.id,
            volunteer.id,
            lapsed_host.id,
        ]
    )
    topic_action = NotificationTopicAction.general__year_recap

    # only on for volunteers, so only they are told
    feature_flags.set_definition(
        "couchers_year_recap_enabled",
        {"defaultValue": False, "rules": [{"condition": {"is_volunteer": True}, "force": True}]},
    )
    with real_editor_session(super_token) as editor_api:
        editor_api.SendYearRecapNotification(editor_pb2.SendYearRecapNotificationReq())
    push = push_collector.pop_for_user(volunteer.id, last=True)
    assert push.content.title == "Remember your Couchers adventures from 2024?"
    assert push_collector.count_for_user(user.id) == 0

    feature_flags.set("couchers_year_recap_enabled", True)
    # what the email's unsubscribe link does
    notifications_api.set_notification_settings(
        token=email_off_token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic, action=topic_action.action, delivery_method="email", enabled=False
            )
        ],
    )

    with real_editor_session(super_token) as editor_api:
        editor_api.SendYearRecapNotification(editor_pb2.SendYearRecapNotificationReq())
        # sending again tells no one twice
        editor_api.SendYearRecapNotification(editor_pb2.SendYearRecapNotificationReq())

    assert push_collector.count_for_user(volunteer.id) == 0
    year = recap_year()
    push = push_collector.pop_for_user(user.id, last=True)
    assert push.content.title == f"Your {year} on Couchers is here"
    # members who fell off are reminded of their last year with stays
    push = push_collector.pop_for_user(lapsed_host.id, last=True)
    assert push.content.title == "Remember your Couchers adventures from 2024?"
    assert push.content.action_url
    assert push.content.action_url.startswith(f"{urls.year_recap_link()}?open=")
    email = email_collector.pop_for_recipient(user.email, last=True)
    assert f"We made you something: a look back at your {year} on Couchers" in email.subject
    assert urls.year_recap_link() in email.plain
    push = push_collector.pop_for_user(inactive_user.id, last=True)
    assert push.content.title == f"See what happened on Couchers in {year}"
    assert push.content.body == "What's new in your community, and your couch personality."

    email = email_collector.pop_for_recipient(no_push_user.email, last=True)
    assert f"We made you something: a look back at your {year} on Couchers" in email.subject
    email = email_collector.pop_for_recipient(lapsed_host.email, last=True)
    assert "Remember your Couchers adventures from 2024?" in email.subject
    assert "Here's your story so far" in email.plain
    assert email_collector.count_for_recipient(email_off_user.email) == 0
    # members without a saved recap can't see it, so they aren't told
    assert push_collector.count_for_user(without_recap.id) == 0
    assert email_collector.count_for_recipient(without_recap.email) == 0


def test_get_topic_actions_by_delivery_type(db):
    user, token = generate_user()

    # these are enabled by default
    assert NotificationDeliveryType.push in NotificationTopicAction.reference__receive_friend.defaults
    assert NotificationDeliveryType.push in NotificationTopicAction.host_request__accept.defaults

    # these are disabled by default
    assert NotificationDeliveryType.push not in NotificationTopicAction.event__create_any.defaults
    assert NotificationDeliveryType.push not in NotificationTopicAction.discussion__create.defaults

    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=NotificationTopicAction.reference__receive_friend.topic,
                action=NotificationTopicAction.reference__receive_friend.action,
                delivery_method="push",
                enabled=False,
            ),
            notifications_pb2.SingleNotificationPreference(
                topic=NotificationTopicAction.event__create_any.topic,
                action=NotificationTopicAction.event__create_any.action,
                delivery_method="push",
                enabled=True,
            ),
        ],
    )

    with session_scope() as session:
        deliver = get_topic_actions_by_delivery_type(session, user.id, NotificationDeliveryType.push)
        assert NotificationTopicAction.reference__receive_friend not in deliver
        assert NotificationTopicAction.host_request__accept in deliver
        assert NotificationTopicAction.event__create_any in deliver
        assert NotificationTopicAction.discussion__create not in deliver
        assert NotificationTopicAction.account_deletion__start in deliver


def test_reset_preference(db):
    user, token = generate_user()

    topic_action = NotificationTopicAction.event__create_any
    # neither delivery type is on by default, so enabling both leaves two overrides to tell apart
    assert NotificationDeliveryType.push not in topic_action.defaults
    assert NotificationDeliveryType.email not in topic_action.defaults

    def get_setting() -> notifications_pb2.NotificationItem:
        res = notifications_api.get_notification_settings(token=token)
        items: list[notifications_pb2.NotificationItem] = [
            item
            for group in res.groups
            for topic in group.topics
            if topic.topic == topic_action.topic
            for item in topic.items
            if item.action == topic_action.action
        ]
        (item,) = items
        return item

    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method=delivery_method,
                enabled=True,
            )
            for delivery_method in ["push", "email"]
        ],
    )

    assert get_setting().push
    assert get_setting().email

    # there is no API for clearing an override back to its default, it's only reachable internally
    with session_scope() as session:
        reset_preference(session, user.id, topic_action, NotificationDeliveryType.push)

    # only the push override should go, leaving the email one in place
    assert not get_setting().push
    assert get_setting().email


def test_event_reminder_email_sent(db, email_collector: EmailCollector):
    user, token = generate_user()
    title = "Board Game Night"

    # Saturday, July 5, 2025 at 4:40:00 AM UTC
    start_time = timestamp_pb2.Timestamp(seconds=1751690400)
    timezone = "Etc/GMT-2"  # Etc/GMT-2 means GMT+2
    expected_time_str = "Saturday, 5 July, 6:40 am"

    with session_scope() as session:
        user_in_session = session.get_one(User, user.id)

        notify(
            session,
            user_id=user.id,
            topic_action=NotificationTopicAction.event__reminder,
            key="",
            data=notification_data_pb2.EventReminder(
                event=events_pb2.Event(
                    event_id=1, slug="board-game-night", title=title, start_time=start_time, timezone=timezone
                ),
                user=user_model_to_pb(user_in_session, session, make_background_user_context(user_id=user.id)),
            ),
        )

    email = email_collector.pop_for_recipient(user.email, last=True)
    assert email.recipient == user.email
    assert title in email.html
    assert title in email.plain
    assert expected_time_str in email.html
    assert expected_time_str in email.plain


def test_notify_many(db):
    user1, _ = generate_user()
    user2, _ = generate_user()

    with session_scope() as session:
        notify_many(session, [])

    with session_scope() as session:
        notify_many(
            session,
            [
                PendingNotification(
                    user_id=user1.id,
                    topic_action=NotificationTopicAction.badge__add,
                    key="a",
                    data=notification_data_pb2.BadgeAdd(badge_id="volunteer"),
                ),
                PendingNotification(
                    user_id=user2.id,
                    topic_action=NotificationTopicAction.badge__remove,
                    key="b",
                ),
            ],
        )

    with session_scope() as session:
        notifications = session.execute(select(Notification).order_by(Notification.id)).scalars().all()
        assert [(n.user_id, n.topic_action, n.key) for n in notifications] == [
            (user1.id, NotificationTopicAction.badge__add, "a"),
            (user2.id, NotificationTopicAction.badge__remove, "b"),
        ]
        assert notification_data_pb2.BadgeAdd.FromString(notifications[0].data).badge_id == "volunteer"
        assert notifications[1].data == b""

        jobs = (
            session.execute(
                select(BackgroundJob)
                .where(BackgroundJob.job_type == handle_notification.__name__)
                .order_by(BackgroundJob.id)
            )
            .scalars()
            .all()
        )
        assert [jobs_pb2.HandleNotificationPayload.FromString(job.payload).notification_id for job in jobs] == [
            n.id for n in notifications
        ]


def test_RegisterMobilePushNotificationSubscription(db):
    user, token = generate_user()

    notifications_api.register_mobile_push_notification_subscription(
        token=token,
        push_token="ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
        device_name="My iPhone",
        device_type="ios",
    )

    # Check subscription was created
    with session_scope() as session:
        sub = session.execute(
            select(PushNotificationSubscription).where(PushNotificationSubscription.user_id == user.id)
        ).scalar_one()
        assert sub.platform == PushNotificationPlatform.expo
        assert sub.token == "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]"
        assert sub.device_name == "My iPhone"
        assert sub.device_type == DeviceType.ios
        assert sub.disabled_at == DATETIME_INFINITY


def test_RegisterMobilePushNotificationSubscription_android(db):
    user, token = generate_user()

    notifications_api.register_mobile_push_notification_subscription(
        token=token,
        push_token="ExponentPushToken[yyyyyyyyyyyyyyyyyyyyyy]",
        device_name="My Android",
        device_type="android",
    )

    with session_scope() as session:
        sub = session.execute(
            select(PushNotificationSubscription).where(PushNotificationSubscription.user_id == user.id)
        ).scalar_one()
        assert sub.platform == PushNotificationPlatform.expo
        assert sub.device_type == DeviceType.android


def test_RegisterMobilePushNotificationSubscription_no_device_type(db):
    user, token = generate_user()

    notifications_api.register_mobile_push_notification_subscription(
        token=token,
        push_token="ExponentPushToken[zzzzzzzzzzzzzzzzzzzzzz]",
    )

    with session_scope() as session:
        sub = session.execute(
            select(PushNotificationSubscription).where(PushNotificationSubscription.user_id == user.id)
        ).scalar_one()
        assert sub.platform == PushNotificationPlatform.expo
        assert sub.device_name is None
        assert sub.device_type is None


def test_RegisterMobilePushNotificationSubscription_re_enable(db):
    user, token = generate_user()

    # Create a disabled subscription directly in the DB
    with session_scope() as session:
        sub = PushNotificationSubscription(
            user_id=user.id,
            platform=PushNotificationPlatform.expo,
            token="ExponentPushToken[reeeeeeeeeeeeeeeeeeeee]",
            device_name="Old Device",
            device_type=DeviceType.ios,
        )
        sub.disabled_at = now()
        session.add(sub)
        session.flush()
        sub_id = sub.id

    # Re-register with the same token
    notifications_api.register_mobile_push_notification_subscription(
        token=token,
        push_token="ExponentPushToken[reeeeeeeeeeeeeeeeeeeee]",
        device_name="New Device Name",
        device_type="android",
    )

    # Check subscription was re-enabled and updated
    with session_scope() as session:
        sub = session.execute(
            select(PushNotificationSubscription).where(PushNotificationSubscription.id == sub_id)
        ).scalar_one()
        assert sub.disabled_at == DATETIME_INFINITY
        assert sub.device_name == "New Device Name"
        assert sub.device_type == DeviceType.android


def test_RegisterMobilePushNotificationSubscription_already_exists(db):
    user, token = generate_user()

    # Create an active subscription directly in the DB
    with session_scope() as session:
        sub = PushNotificationSubscription(
            user_id=user.id,
            platform=PushNotificationPlatform.expo,
            token="ExponentPushToken[existingtoken]",
            device_name="Existing Device",
            device_type=DeviceType.ios,
        )
        session.add(sub)

    # Try to register with the same token - should just return without error
    notifications_api.register_mobile_push_notification_subscription(
        token=token,
        push_token="ExponentPushToken[existingtoken]",
        device_name="Different Name",
    )

    # Check subscription was NOT modified (already active)
    with session_scope() as session:
        sub = session.execute(
            select(PushNotificationSubscription).where(
                PushNotificationSubscription.token == "ExponentPushToken[existingtoken]"
            )
        ).scalar_one()
        assert sub.device_name == "Existing Device"  # unchanged


def test_SendTestMobilePushNotification(db, push_collector: PushCollector):
    user, token = generate_user()

    notifications_api.send_test_mobile_push_notification(token=token)

    push = push_collector.pop_for_user(user.id, last=True)
    assert push.content.title == "Mobile notifications test"
    assert push.content.body == "If you see this on your phone, everything is wired up correctly 🎉"


def test_get_expo_push_receipts(db):
    mock_response = Mock()
    mock_response.status_code = 200
    mock_response.json.return_value = {
        "data": {
            "ticket-1": {"status": "ok"},
            "ticket-2": {"status": "error", "details": {"error": "DeviceNotRegistered"}},
        }
    }

    with patch("couchers.notifications.expo_api.requests.post", return_value=mock_response) as mock_post:
        result = get_expo_push_receipts(["ticket-1", "ticket-2"])

        mock_post.assert_called_once()
        call_args = mock_post.call_args
        assert call_args[0][0] == "https://exp.host/--/api/v2/push/getReceipts"
        assert call_args[1]["json"] == {"ids": ["ticket-1", "ticket-2"]}

    assert result == {
        "ticket-1": {"status": "ok"},
        "ticket-2": {"status": "error", "details": {"error": "DeviceNotRegistered"}},
    }


def test_get_expo_push_receipts_empty(db):
    result = get_expo_push_receipts([])
    assert result == {}


def test_check_expo_push_receipts_success(db):
    """Test batch receipt checking with successful delivery."""
    user, token = generate_user()

    # Create a push subscription and delivery attempt (old enough to be checked)
    with session_scope() as session:
        sub = PushNotificationSubscription(
            user_id=user.id,
            platform=PushNotificationPlatform.expo,
            token="ExponentPushToken[testtoken123]",
            device_name="Test Device",
            device_type=DeviceType.ios,
        )
        session.add(sub)
        session.flush()

        attempt = PushNotificationDeliveryAttempt(
            push_notification_subscription_id=sub.id,
            outcome=PushNotificationDeliveryOutcome.success,
            status_code=200,
            expo_ticket_id="test-ticket-id",
        )
        session.add(attempt)
        session.flush()
        # Make the attempt old enough to be checked (>15 min)
        attempt.time = now() - timedelta(minutes=20)
        attempt_id = attempt.id
        sub_id = sub.id

    # Mock the receipt API call
    with patch("couchers.notifications.expo_api.requests.post") as mock_post:
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {"data": {"test-ticket-id": {"status": "ok"}}}

        check_expo_push_receipts(empty_pb2.Empty())

    # Verify the attempt was updated
    with session_scope() as session:
        attempt = session.execute(
            select(PushNotificationDeliveryAttempt).where(PushNotificationDeliveryAttempt.id == attempt_id)
        ).scalar_one()
        assert attempt.receipt_checked_at is not None
        assert attempt.receipt_status == "ok"
        assert attempt.receipt_error_code is None

        # Subscription should still be enabled
        sub = session.execute(
            select(PushNotificationSubscription).where(PushNotificationSubscription.id == sub_id)
        ).scalar_one()
        assert sub.disabled_at == DATETIME_INFINITY


def test_check_expo_push_receipts_device_not_registered(db, frozen_timewarp):
    """Test batch receipt checking with DeviceNotRegistered error disables subscription."""
    user, token = generate_user()

    # Create a push subscription and delivery attempt
    with session_scope() as session:
        sub = PushNotificationSubscription(
            user_id=user.id,
            platform=PushNotificationPlatform.expo,
            token="ExponentPushToken[devicegone]",
            device_name="Test Device",
            device_type=DeviceType.android,
        )
        session.add(sub)
        session.flush()

        attempt = PushNotificationDeliveryAttempt(
            push_notification_subscription_id=sub.id,
            outcome=PushNotificationDeliveryOutcome.success,
            status_code=200,
            expo_ticket_id="ticket-device-gone",
        )
        session.add(attempt)
        session.flush()
        # Make the attempt old enough to be checked
        attempt.time = now() - timedelta(minutes=20)
        attempt_id = attempt.id
        sub_id = sub.id

    # Mock the receipt API call with DeviceNotRegistered error
    with patch("couchers.notifications.expo_api.requests.post") as mock_post:
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {
            "data": {
                "ticket-device-gone": {
                    "status": "error",
                    "details": {"error": "DeviceNotRegistered"},
                }
            }
        }

        check_expo_push_receipts(empty_pb2.Empty())

    # Verify the attempt was updated and subscription disabled
    with session_scope() as session:
        attempt = session.execute(
            select(PushNotificationDeliveryAttempt).where(PushNotificationDeliveryAttempt.id == attempt_id)
        ).scalar_one()
        assert attempt.receipt_checked_at is not None
        assert attempt.receipt_status == "error"
        assert attempt.receipt_error_code == "DeviceNotRegistered"

        # Subscription should be disabled
        sub = session.execute(
            select(PushNotificationSubscription).where(PushNotificationSubscription.id == sub_id)
        ).scalar_one()
        assert sub.disabled_at == now()


def test_check_expo_push_receipts_not_found(db):
    """Test batch receipt checking when ticket not found (expired)."""
    user, token = generate_user()

    with session_scope() as session:
        sub = PushNotificationSubscription(
            user_id=user.id,
            platform=PushNotificationPlatform.expo,
            token="ExponentPushToken[notfound]",
        )
        session.add(sub)
        session.flush()

        attempt = PushNotificationDeliveryAttempt(
            push_notification_subscription_id=sub.id,
            outcome=PushNotificationDeliveryOutcome.success,
            status_code=200,
            expo_ticket_id="unknown-ticket",
        )
        session.add(attempt)
        session.flush()
        # Make the attempt old enough to be checked
        attempt.time = now() - timedelta(minutes=15)
        attempt_id = attempt.id
        sub_id = sub.id

    # Mock empty receipt response (ticket not found)
    with patch("couchers.notifications.expo_api.requests.post") as mock_post:
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {"data": {}}

        check_expo_push_receipts(empty_pb2.Empty())

    with session_scope() as session:
        attempt = session.execute(
            select(PushNotificationDeliveryAttempt).where(PushNotificationDeliveryAttempt.id == attempt_id)
        ).scalar_one()
        assert attempt.receipt_checked_at is not None
        assert attempt.receipt_status == "not_found"

        # Subscription should still be enabled
        sub = session.execute(
            select(PushNotificationSubscription).where(PushNotificationSubscription.id == sub_id)
        ).scalar_one()
        assert sub.disabled_at == DATETIME_INFINITY


def test_check_expo_push_receipts_skips_already_checked(db):
    """Test that already-checked receipts are not re-checked."""
    user, token = generate_user()

    # Create an attempt that was already checked
    with session_scope() as session:
        sub = PushNotificationSubscription(
            user_id=user.id,
            platform=PushNotificationPlatform.expo,
            token="ExponentPushToken[alreadychecked]",
        )
        session.add(sub)
        session.flush()

        attempt = PushNotificationDeliveryAttempt(
            push_notification_subscription_id=sub.id,
            outcome=PushNotificationDeliveryOutcome.success,
            status_code=200,
            expo_ticket_id="already-checked-ticket",
            receipt_checked_at=now(),
            receipt_status="ok",
        )
        session.add(attempt)
        session.flush()
        # Make the attempt old enough
        attempt.time = now() - timedelta(minutes=15)

    # Should not call the API since the only attempt is already checked
    with patch("couchers.notifications.expo_api.requests.post") as mock_post:
        check_expo_push_receipts(empty_pb2.Empty())
        mock_post.assert_not_called()


def test_SendDevPushNotification_success(db, push_collector: PushCollector):
    """Test SendDevPushNotification sends push with all specified parameters."""
    user, token = generate_user()

    # Enable dev APIs for this test
    config.ENABLE_DEV_APIS = True

    notifications_api.send_dev_push_notification(
        token=token,
        title="Test Dev Title",
        body="Test dev notification body",
        icon="https://example.com/icon.png",
        url="https://example.com/action",
        key="test-key",
        ttl=3600,
    )

    push = push_collector.pop_for_user(user.id, last=True)
    assert push.content.title == "Test Dev Title"
    assert push.content.body == "Test dev notification body"
    assert push.content.action_url == "https://example.com/action"
    assert push.content.icon_url == "https://example.com/icon.png"
    assert push.topic_action == "adhoc:testing"
    assert push.key == "test-key"
    assert push.ttl == 3600


def test_SendDevPushNotification_minimal(db, push_collector: PushCollector):
    """Test SendDevPushNotification with minimal parameters."""
    user, token = generate_user()

    config.ENABLE_DEV_APIS = True

    notifications_api.send_dev_push_notification(
        token=token,
        title="Minimal Title",
        body="Minimal body",
    )

    push = push_collector.pop_for_user(user.id, last=True)
    assert push.content.title == "Minimal Title"
    assert push.content.body == "Minimal body"
    assert push.topic_action == "adhoc:testing"


def test_SendDevPushNotification_disabled(db, push_collector: PushCollector):
    """Test SendDevPushNotification fails when ENABLE_DEV_APIS is disabled."""
    user, token = generate_user()

    # Ensure dev APIs are disabled (default in tests)
    config.ENABLE_DEV_APIS = False

    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, lambda d: "Development APIs are not enabled" in d):
        notifications_api.send_dev_push_notification(
            token=token,
            title="Should Fail",
            body="This should not be sent",
        )

    assert push_collector.count_for_user(user.id) == 0


def test_SendDevPushNotification_push_notifications_disabled(db, push_collector: PushCollector):
    """Test SendDevPushNotification fails when push notifications are disabled."""
    user, token = generate_user()

    config.ENABLE_DEV_APIS = True
    config.PUSH_NOTIFICATIONS_ENABLED = False

    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, lambda d: "Push notifications are currently disabled" in d):
        notifications_api.send_dev_push_notification(
            token=token,
            title="Should Fail",
            body="This should not be sent",
        )

    assert push_collector.count_for_user(user.id) == 0


def test_check_expo_push_receipts_skips_too_recent(db):
    """Test that too-recent receipts (<15 min) are not checked."""
    user, token = generate_user()

    # Create a recent attempt (not old enough to check)
    with session_scope() as session:
        sub = PushNotificationSubscription(
            user_id=user.id,
            platform=PushNotificationPlatform.expo,
            token="ExponentPushToken[recent]",
        )
        session.add(sub)
        session.flush()

        attempt = PushNotificationDeliveryAttempt(
            push_notification_subscription_id=sub.id,
            outcome=PushNotificationDeliveryOutcome.success,
            status_code=200,
            expo_ticket_id="recent-ticket",
        )
        session.add(attempt)
        session.flush()
        # Make the attempt only 5 minutes old (too recent)
        attempt.time = now() - timedelta(minutes=5)

    # Should not call the API since the attempt is too recent
    with patch("couchers.notifications.expo_api.requests.post") as mock_post:
        check_expo_push_receipts(empty_pb2.Empty())
        mock_post.assert_not_called()


def test_check_expo_push_receipts_batch(db):
    """Test that multiple receipts are checked in a single batch."""
    user, token = generate_user()

    # Create multiple delivery attempts
    attempt_ids = []
    with session_scope() as session:
        sub = PushNotificationSubscription(
            user_id=user.id,
            platform=PushNotificationPlatform.expo,
            token="ExponentPushToken[batch]",
        )
        session.add(sub)
        session.flush()

        for i in range(3):
            attempt = PushNotificationDeliveryAttempt(
                push_notification_subscription_id=sub.id,
                outcome=PushNotificationDeliveryOutcome.success,
                status_code=200,
                expo_ticket_id=f"batch-ticket-{i}",
            )
            session.add(attempt)
            session.flush()
            attempt.time = now() - timedelta(minutes=20)
            attempt_ids.append(attempt.id)

    # Mock the batch receipt API call
    with patch("couchers.notifications.expo_api.requests.post") as mock_post:
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {
            "data": {
                "batch-ticket-0": {"status": "ok"},
                "batch-ticket-1": {"status": "ok"},
                "batch-ticket-2": {"status": "ok"},
            }
        }

        check_expo_push_receipts(empty_pb2.Empty())

        # Should only call the API once for all tickets
        assert mock_post.call_count == 1

    # Verify all attempts were updated
    with session_scope() as session:
        for attempt_id in attempt_ids:
            attempt = session.execute(
                select(PushNotificationDeliveryAttempt).where(PushNotificationDeliveryAttempt.id == attempt_id)
            ).scalar_one()
            assert attempt.receipt_checked_at is not None
            assert attempt.receipt_status == "ok"


def test_DebugRedeliverPushNotification_success(db, push_collector: PushCollector):
    """Test DebugRedeliverPushNotification redelivers an existing notification."""
    user, token = generate_user()

    config.ENABLE_DEV_APIS = True

    # Create a notification for the user
    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=NotificationTopicAction.badge__add,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer for Couchers.org",
            ),
        )

    process_job()

    # Pop the initial push notification
    push_collector.pop_for_user(user.id, last=True)

    # Get the notification_id
    with session_scope() as session:
        notification = session.execute(select(Notification).where(Notification.user_id == user.id)).scalar_one()
        notification_id = notification.id

    # Redeliver the notification
    notifications_api.debug_redeliver_push_notification(token=token, notification_id=notification_id)

    # Verify a new push was sent
    push = push_collector.pop_for_user(user.id, last=True)
    assert "Active Volunteer" in push.content.title
    assert push.topic_action == "badge:add"
    assert push.key == "test-badge"


def test_DebugRedeliverPushNotification_not_found(db, push_collector: PushCollector):
    """Test DebugRedeliverPushNotification fails when notification doesn't exist."""
    user, token = generate_user()

    config.ENABLE_DEV_APIS = True

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, lambda d: "notification not found" in d.lower()):
        notifications_api.debug_redeliver_push_notification(token=token, notification_id=999999)

    assert push_collector.count_for_user(user.id) == 0


def test_DebugRedeliverPushNotification_wrong_user(db, push_collector: PushCollector):
    """Test DebugRedeliverPushNotification fails when notification belongs to another user."""
    owner_user, owner_token = generate_user()
    other_user, other_token = generate_user()

    config.ENABLE_DEV_APIS = True

    # Create a notification for owner_user
    with session_scope() as session:
        notify(
            session,
            user_id=owner_user.id,
            topic_action=NotificationTopicAction.badge__add,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer for Couchers.org",
            ),
        )

    process_job()

    # Get the notification_id
    with session_scope() as session:
        notification = session.execute(select(Notification).where(Notification.user_id == owner_user.id)).scalar_one()
        notification_id = notification.id

    # user2 tries to redeliver user1's notification
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, lambda d: "notification not found" in d.lower()):
        notifications_api.debug_redeliver_push_notification(token=other_token, notification_id=notification_id)

    assert push_collector.count_for_user(other_user.id) == 0


def test_DebugRedeliverPushNotification_disabled(db, push_collector: PushCollector):
    """Test DebugRedeliverPushNotification fails when ENABLE_DEV_APIS is disabled."""
    user, token = generate_user()

    config.ENABLE_DEV_APIS = False

    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, lambda d: "Development APIs are not enabled" in d):
        notifications_api.debug_redeliver_push_notification(token=token, notification_id=1)

    assert push_collector.count_for_user(user.id) == 0


def test_DebugRedeliverPushNotification_push_notifications_disabled(db, push_collector: PushCollector):
    """Test DebugRedeliverPushNotification fails when push notifications are disabled."""
    user, token = generate_user()

    config.ENABLE_DEV_APIS = True
    config.PUSH_NOTIFICATIONS_ENABLED = False

    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, lambda d: "Push notifications are currently disabled" in d):
        notifications_api.debug_redeliver_push_notification(token=token, notification_id=1)

    assert push_collector.count_for_user(user.id) == 0


def test_handle_notification_email_delivery(db, email_collector: EmailCollector):
    """Test that email notifications are delivered when email preference is enabled."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.badge__add

    # Enable email notifications for this topic
    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="email",
                enabled=True,
            )
        ],
    )

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer",
            ),
        )

    email = email_collector.pop_for_recipient(user.email, last=True)
    assert email.recipient == user.email

    with session_scope() as session:
        delivery = session.execute(
            select(NotificationDelivery)
            .join(Notification, Notification.id == NotificationDelivery.notification_id)
            .where(Notification.user_id == user.id)
            .where(NotificationDelivery.delivery_type == NotificationDeliveryType.email)
        ).scalar_one()
        assert delivery.delivered is not None


def test_handle_notification_push_delivery(db, push_collector: PushCollector):
    """Test that push notifications are delivered immediately when push preference is enabled."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.badge__add

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer",
            ),
        )

    process_job()

    push = push_collector.pop_for_user(user.id, last=True)
    assert "Active Volunteer" in push.content.title

    with session_scope() as session:
        delivery = session.execute(
            select(NotificationDelivery)
            .join(Notification, Notification.id == NotificationDelivery.notification_id)
            .where(Notification.user_id == user.id)
            .where(NotificationDelivery.delivery_type == NotificationDeliveryType.push)
        ).scalar_one()
        assert delivery.delivered is not None


def test_handle_notification_digest_delivery(db):
    """Test that digest notifications are queued without a delivered timestamp."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.badge__add

    # Enable only digest notifications for this topic
    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="push",
                enabled=False,
            ),
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="digest",
                enabled=True,
            ),
        ],
    )

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer",
            ),
        )

    process_job()

    # Verify digest NotificationDelivery was created WITHOUT delivered timestamp
    with session_scope() as session:
        delivery = session.execute(
            select(NotificationDelivery)
            .join(Notification, Notification.id == NotificationDelivery.notification_id)
            .where(Notification.user_id == user.id)
            .where(NotificationDelivery.delivery_type == NotificationDeliveryType.digest)
        ).scalar_one()
        assert delivery.delivered is None


def test_handle_notification_banned_user_no_email(db, email_collector: EmailCollector):
    """Test that banned users don't receive email notifications."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.badge__add

    # Enable email notifications
    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="email",
                enabled=True,
            )
        ],
    )

    # Ban the user
    with session_scope() as session:
        session.execute(update(User).where(User.id == user.id).values(banned_at=now()))

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer",
            ),
        )

    # Email should not be sent to the banned user
    assert email_collector.count_for_recipient(user.email) == 0


def test_handle_notification_deleted_user_no_regular_email(db, email_collector: EmailCollector):
    """Test that deleted users don't receive non-account-deletion email notifications."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.badge__add

    # Enable email notifications
    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="email",
                enabled=True,
            )
        ],
    )

    # Delete the user
    with session_scope() as session:
        session.execute(update(User).where(User.id == user.id).values(deleted_at=now()))

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer",
            ),
        )

    # Email should not be sent to deleted user for non-account-deletion notification
    assert email_collector.count_for_recipient(user.email) == 0


def test_handle_notification_deleted_user_receives_account_deletion_email(db, email_collector: EmailCollector):
    """Test that deleted users CAN receive account deletion notifications."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.account_deletion__complete

    # Delete the user
    with session_scope() as session:
        session.execute(update(User).where(User.id == user.id).values(deleted_at=now()))

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="",
            data=notification_data_pb2.AccountDeletionComplete(
                undelete_token="test-token",
                undelete_days=7,
            ),
        )

    # Email SHOULD be sent to deleted user for account deletion notification
    email = email_collector.pop_for_recipient(user.email, last=True)
    assert email.recipient == user.email


def test_handle_notification_do_not_email_respected(db, email_collector: EmailCollector):
    """Test that users with do_not_email set don't receive non-critical emails."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.badge__add

    # Enable email notifications
    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="email",
                enabled=True,
            )
        ],
    )

    # Set do_not_email (requires hosting/meetup status to be set due to DB constraint)
    with session_scope() as session:
        session.execute(
            update(User)
            .where(User.id == user.id)
            .values(
                hosting_status=HostingStatus.cant_host,
                meetup_status=MeetupStatus.does_not_want_to_meetup,
                do_not_email=True,
            )
        )

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer",
            ),
        )

    # Email should not be sent when do_not_email is True
    assert email_collector.count_for_recipient(user.email) == 0


def test_handle_notification_critical_bypasses_do_not_email(db, email_collector: EmailCollector):
    """Test that critical notifications bypass do_not_email setting."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.password__change

    # Set do_not_email (requires hosting/meetup status to be set due to DB constraint)
    with session_scope() as session:
        session.execute(
            update(User)
            .where(User.id == user.id)
            .values(
                hosting_status=HostingStatus.cant_host,
                meetup_status=MeetupStatus.does_not_want_to_meetup,
                do_not_email=True,
            )
        )

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="",
            data=None,
        )

    # Critical email SHOULD be sent even with do_not_email=True
    email = email_collector.pop_for_recipient(user.email, last=True)
    assert email.recipient == user.email


def test_handle_notification_duplicate_delivery_skipped(db, push_collector: PushCollector):
    """Test that duplicate deliveries are skipped when NotificationDelivery already exists."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.badge__add

    # Create notification manually
    with session_scope() as session:
        notification = Notification(
            user_id=user.id,
            topic_action=topic_action,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer",
            ).SerializeToString(),
        )
        session.add(notification)
        session.flush()
        notification_id = notification.id

        # Manually create a push delivery (simulating it was already delivered)
        session.add(
            NotificationDelivery(
                notification_id=notification_id,
                delivery_type=NotificationDeliveryType.push,
                delivered=now(),
            )
        )

    # Try to handle the notification again
    handle_notification(jobs_pb2.HandleNotificationPayload(notification_id=notification_id))

    # No new push should be sent since delivery already exists
    assert push_collector.count_for_user(user.id) == 0

    # Verify only one delivery exists
    with session_scope() as session:
        delivery_count = len(
            session.execute(
                select(NotificationDelivery)
                .where(NotificationDelivery.notification_id == notification_id)
                .where(NotificationDelivery.delivery_type == NotificationDeliveryType.push)
            )
            .scalars()
            .all()
        )
        assert delivery_count == 1


def test_handle_notification_deferred_when_content_not_visible(db):
    """Test that notifications linked to non-visible moderated content are deferred."""
    moderator = Moderator()
    recipient_user, recipient_token = generate_user(complete_profile=True)
    sender_user, sender_token = generate_user(complete_profile=True)

    # Create a friend request (which creates a moderation state)
    # This also queues a notification via SendFriendRequest
    with api_session(sender_token) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=recipient_user.id))

    # Process the queued job (handle_notification)
    process_job()

    # The notification should exist but have no deliveries because content is shadowed
    with session_scope() as session:
        notification = session.execute(
            select(Notification)
            .where(Notification.user_id == recipient_user.id)
            .where(Notification.topic_action == NotificationTopicAction.friend_request__create)
        ).scalar_one()

        deliveries = (
            session.execute(select(NotificationDelivery).where(NotificationDelivery.notification_id == notification.id))
            .scalars()
            .all()
        )
        # No deliveries because content is not yet visible (shadowed)
        assert len(deliveries) == 0


def test_handle_notification_delivered_when_content_visible(db):
    """Test that notifications linked to visible moderated content are delivered."""
    moderator = Moderator()
    recipient_user, recipient_token = generate_user(complete_profile=True)
    sender_user, sender_token = generate_user(complete_profile=True)

    # Create a friend request
    with api_session(sender_token) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=recipient_user.id))
        res = api.ListFriendRequests(empty_pb2.Empty())
        fr_id = res.sent[0].friend_request_id

    # Process initial job (which is deferred because content is shadowed)
    process_job()

    # Approve the friend request so it becomes visible (this queues the notification job again)
    moderator.approve_friend_request(fr_id)

    # Process the notification job that was re-queued after approval
    process_jobs()

    # Notification should have been delivered
    with session_scope() as session:
        notification = session.execute(
            select(Notification)
            .where(Notification.user_id == recipient_user.id)
            .where(Notification.topic_action == NotificationTopicAction.friend_request__create)
        ).scalar_one()

        deliveries = (
            session.execute(select(NotificationDelivery).where(NotificationDelivery.notification_id == notification.id))
            .scalars()
            .all()
        )
        # At least one delivery should exist
        assert len(deliveries) > 0


def test_notification_serializes_shadowed_actor(db):
    moderator = Moderator()
    recipient, _ = generate_user(complete_profile=True)
    sender, sender_token = generate_user(complete_profile=True)

    with session_scope() as session:
        session.execute(update(User).where(User.id == sender.id).values(shadowed_at=now()))

    with api_session(sender_token) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=recipient.id))

    process_job()

    with session_scope() as session:
        notification = session.execute(
            select(Notification)
            .where(Notification.user_id == recipient.id)
            .where(Notification.topic_action == NotificationTopicAction.friend_request__create)
        ).scalar_one()
        data = notification_data_pb2.FriendRequestCreate.FromString(notification.data)
        assert data.other_user.user_id == sender.id
        assert not data.other_user.is_ghost


def test_handle_notification_multiple_delivery_types(
    db, email_collector: EmailCollector, push_collector: PushCollector
):
    """Test that multiple delivery types are processed for a single notification."""
    user, token = generate_user()

    topic_action = NotificationTopicAction.badge__add

    # Enable both email and push notifications
    notifications_api.set_notification_settings(
        token=token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="email",
                enabled=True,
            ),
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="push",
                enabled=True,
            ),
            notifications_pb2.SingleNotificationPreference(
                topic=topic_action.topic,
                action=topic_action.action,
                delivery_method="digest",
                enabled=True,
            ),
        ],
    )

    with session_scope() as session:
        notify(
            session,
            user_id=user.id,
            topic_action=topic_action,
            key="test-badge",
            data=notification_data_pb2.BadgeAdd(
                badge_id="volunteer",
                badge_name="Active Volunteer",
                badge_description="This user is an active volunteer",
            ),
        )

    # Email should be sent
    email_collector.pop_for_recipient(user.email, last=True)

    # Push should be sent
    push = push_collector.pop_for_user(user.id, last=True)
    assert "Active Volunteer" in push.content.title

    # All three delivery types should have deliveries
    with session_scope() as session:
        notification = session.execute(select(Notification).where(Notification.user_id == user.id)).scalar_one()

        deliveries = (
            session.execute(select(NotificationDelivery).where(NotificationDelivery.notification_id == notification.id))
            .scalars()
            .all()
        )

        delivery_types = {d.delivery_type for d in deliveries}
        assert NotificationDeliveryType.email in delivery_types
        assert NotificationDeliveryType.push in delivery_types
        assert NotificationDeliveryType.digest in delivery_types

        # Email and push should have delivered timestamps
        for delivery in deliveries:
            if delivery.delivery_type in [NotificationDeliveryType.email, NotificationDeliveryType.push]:
                assert delivery.delivered is not None
            elif delivery.delivery_type == NotificationDeliveryType.digest:
                assert delivery.delivered is None


# a real uncompressed P-256 point, so the aes128gcm encryption in send_web_push actually runs
_P256DH_KEY = decode_key("BK7Rp8og3eFJPqm0ofR8F-l2mtNCCCWYo6f_5kSs8jPEFiKetnZHNOglvC6IrgU9vHmgFHlG7gHGtB1HM599sy0")


def _make_web_push_sub(user_id: int) -> int:
    with session_scope() as session:
        sub = PushNotificationSubscription(
            user_id=user_id,
            platform=PushNotificationPlatform.web_push,
            endpoint="https://updates.push.services.mozilla.com/wpush/v2/sometoken",
            auth_key=b"0123456789abcdef",
            p256dh_key=b"0123456789abcdef0123456789abcdef",
            full_subscription_info="{}",
            user_agent="Mozilla/5.0",
        )
        session.add(sub)
        session.flush()
        return sub.id


def test_web_push_bad_request_is_permanent_message_failure(db):
    """A rejected request won't be accepted on a retry, so don't retry it."""
    user, _ = generate_user()
    sub_id = _make_web_push_sub(user.id)

    with patch("couchers.notifications.send_raw_push_notification.send_web_push") as mock_send:
        mock_send.return_value = Mock(status_code=400, text="bad request", headers={})
        send_raw_push_notification_v2(
            jobs_pb2.SendRawPushNotificationPayloadV2(
                push_notification_subscription_id=sub_id,
                title="title",
                body="body",
            )
        )

    with session_scope() as session:
        attempt = session.execute(
            select(PushNotificationDeliveryAttempt).where(
                PushNotificationDeliveryAttempt.push_notification_subscription_id == sub_id
            )
        ).scalar_one()
        assert attempt.outcome == PushNotificationDeliveryOutcome.permanent_message_failure
        assert attempt.status_code == 400

        # the subscription itself is still fine
        sub = session.execute(
            select(PushNotificationSubscription).where(PushNotificationSubscription.id == sub_id)
        ).scalar_one()
        assert sub.disabled_at == DATETIME_INFINITY


@pytest.mark.parametrize("status_code", [401, 403, 413, 429, 500, 502, 503])
def test_web_push_transient_error_is_retried(db, status_code):
    """Anything we don't recognise as permanent stays retryable."""
    user, _ = generate_user()
    sub_id = _make_web_push_sub(user.id)

    with patch("couchers.notifications.send_raw_push_notification.send_web_push") as mock_send:
        mock_send.return_value = Mock(status_code=status_code, text="try again later", headers={})
        with pytest.raises(PushNotificationError):
            send_raw_push_notification_v2(
                jobs_pb2.SendRawPushNotificationPayloadV2(
                    push_notification_subscription_id=sub_id,
                    title="title",
                    body="body",
                )
            )

    with session_scope() as session:
        attempt = session.execute(
            select(PushNotificationDeliveryAttempt).where(
                PushNotificationDeliveryAttempt.push_notification_subscription_id == sub_id
            )
        ).scalar_one()
        assert attempt.outcome == PushNotificationDeliveryOutcome.transient_failure
        assert attempt.status_code == status_code


@pytest.mark.parametrize("status_code", [404, 410])
def test_web_push_gone_disables_subscription(db, frozen_timewarp, status_code):
    user, _ = generate_user()
    sub_id = _make_web_push_sub(user.id)

    with patch("couchers.notifications.send_raw_push_notification.send_web_push") as mock_send:
        mock_send.return_value = Mock(status_code=status_code, text="gone", headers={})
        send_raw_push_notification_v2(
            jobs_pb2.SendRawPushNotificationPayloadV2(
                push_notification_subscription_id=sub_id,
                title="title",
                body="body",
            )
        )

    with session_scope() as session:
        attempt = session.execute(
            select(PushNotificationDeliveryAttempt).where(
                PushNotificationDeliveryAttempt.push_notification_subscription_id == sub_id
            )
        ).scalar_one()
        assert attempt.outcome == PushNotificationDeliveryOutcome.permanent_subscription_failure

        sub = session.execute(
            select(PushNotificationSubscription).where(PushNotificationSubscription.id == sub_id)
        ).scalar_one()
        assert sub.disabled_at == now()


@pytest.mark.parametrize(("ttl", "expected"), [(0, "no-cache"), (3600, "cache")])
def test_web_push_sends_wns_cache_policy(ttl, expected):
    """WNS (Windows Notification Service, Edge's push backend) rejects a mismatched cache policy and ttl."""
    with patch("couchers.notifications.web_push_api.requests.post") as mock_post:
        send_web_push(
            b"data",
            "https://wns2-par02p.notify.windows.com/w/?token=abc",
            b"0123456789abcdef",
            _P256DH_KEY,
            "mailto:testing@couchers.org.invalid",
            config.PUSH_NOTIFICATIONS_VAPID_PRIVATE_KEY,
            ttl=ttl,
        )

    headers = mock_post.call_args.kwargs["headers"]
    assert headers["ttl"] == str(ttl)
    assert headers["x-wns-cache-policy"] == expected


def test_web_push_bad_request_reports_wns_error_to_sentry(db):
    """WNS explains a rejection in headers with an empty body, and the drop is silent otherwise."""
    user, _ = generate_user()
    sub_id = _make_web_push_sub(user.id)

    with (
        patch("couchers.notifications.send_raw_push_notification.send_web_push") as mock_send,
        patch("couchers.notifications.send_raw_push_notification.sentry_sdk") as mock_sentry,
    ):
        mock_send.return_value = Mock(
            status_code=400,
            text="",
            headers={
                "X-WNS-Error-Description": "Ttl value conflicts with X-WNS-Cache-Policy.",
                "X-WNS-Status": "dropped",
                "Content-Length": "0",
            },
        )
        send_raw_push_notification_v2(
            jobs_pb2.SendRawPushNotificationPayloadV2(
                push_notification_subscription_id=sub_id,
                title="title",
                body="body",
            )
        )

    reported = mock_sentry.capture_exception.call_args[0][0]
    assert reported.response_headers["X-WNS-Error-Description"] == "Ttl value conflicts with X-WNS-Cache-Policy."
    # unrelated headers aren't worth reporting
    assert "Content-Length" not in reported.response_headers
    # the message carries them too, so they show up in the Sentry issue itself
    assert "Ttl value conflicts" in str(reported)

    scope = mock_sentry.new_scope.return_value.__enter__.return_value
    context = scope.set_context.call_args[0][1]
    assert context["status_code"] == 400
    assert context["response_headers"]["X-WNS-Status"] == "dropped"


def test_web_push_success_records_body_verbatim(db):
    """response holds the body exactly as received, never a wrapper around it."""
    user, _ = generate_user()
    sub_id = _make_web_push_sub(user.id)

    with patch("couchers.notifications.send_raw_push_notification.send_web_push") as mock_send:
        mock_send.return_value = Mock(status_code=201, text="ok", headers={"X-WNS-Status": "received"})
        send_raw_push_notification_v2(
            jobs_pb2.SendRawPushNotificationPayloadV2(
                push_notification_subscription_id=sub_id,
                title="title",
                body="body",
            )
        )

    with session_scope() as session:
        attempt = session.execute(
            select(PushNotificationDeliveryAttempt).where(
                PushNotificationDeliveryAttempt.push_notification_subscription_id == sub_id
            )
        ).scalar_one()
        assert attempt.outcome == PushNotificationDeliveryOutcome.success
        assert attempt.response == "ok"
