from datetime import UTC, datetime, timedelta
from typing import cast

import grpc
import pytest
from google.protobuf import empty_pb2, wrappers_pb2
from sqlalchemy import select

from couchers.context import make_interactive_context
from couchers.crypto import hash_password
from couchers.db import session_scope
from couchers.event_log import log_event
from couchers.i18n import LocalizationContext
from couchers.materialized_views import refresh_materialized_views, refresh_materialized_views_rapid
from couchers.models import FriendRelationship, SignupFlow
from couchers.models.logging import EventLog
from couchers.proto import (
    account_pb2,
    api_pb2,
    auth_pb2,
    messages_pb2,
    search_pb2,
)
from couchers.utils import create_coordinate, today
from tests.fixtures.api import conversations as conversations_api
from tests.fixtures.api import events as events_api
from tests.fixtures.api import public_trips as public_trips_api
from tests.fixtures.api import references as references_api
from tests.fixtures.api import reporting as reporting_api
from tests.fixtures.api import requests as requests_api
from tests.fixtures.api import search as search_api
from tests.fixtures.db import generate_user, make_friends
from tests.fixtures.misc import Moderator
from tests.fixtures.sessions import (
    MockGrpcContext,
    account_session,
    api_session,
    auth_api_session,
)
from tests.fixtures.timewarp import FrozenTimewarp
from tests.test_communities import create_community
from tests.test_requests import _create_public_trip


@pytest.fixture(autouse=True)
def _(fast_passwords):
    pass


def _get_events(session, event_type=None):
    """Helper to query EventLog entries, optionally filtered by event_type."""
    stmt = select(EventLog).order_by(EventLog.id)
    if event_type:
        stmt = stmt.where(EventLog.event_type == event_type)
    return session.execute(stmt).scalars().all()


# ===== Unit tests for log_event function =====


def test_log_event_authenticated_context(db):
    """log_event stores event with user_id from context."""
    user, token = generate_user()

    with session_scope() as session:
        context = make_interactive_context(
            grpc_context=cast(grpc.ServicerContext, MockGrpcContext()),
            user_id=user.id,
            is_api_key=False,
            token=token,
            localization=LocalizationContext.en_utc(),
            sofa="test-sofa-123",
        )
        log_event(context, session, "test.event", {"key": "value"})

    with session_scope() as session:
        events = _get_events(session, "test.event")
        assert len(events) == 1
        assert events[0].user_id == user.id
        assert events[0].event_type == "test.event"
        assert events[0].properties == {"key": "value"}
        assert events[0].sofa == "test-sofa-123"
        assert events[0].created is not None


def test_log_event_with_override_user_id(db):
    """log_event uses _override_user_id to set user_id."""
    user, token = generate_user()

    with session_scope() as session:
        context = make_interactive_context(
            grpc_context=cast(grpc.ServicerContext, MockGrpcContext()),
            user_id=None,
            is_api_key=False,
            token=None,
            localization=LocalizationContext.en_utc(),
            sofa="sofa-456",
        )
        log_event(context, session, "account.signup_completed", {"gender": "Woman"}, _override_user_id=user.id)

    with session_scope() as session:
        events = _get_events(session, "account.signup_completed")
        assert len(events) == 1
        assert events[0].user_id == user.id
        assert events[0].properties == {"gender": "Woman"}
        assert events[0].sofa == "sofa-456"


def test_log_event_anonymous(db):
    """log_event stores event with user_id=None when context has no user."""
    with session_scope() as session:
        context = make_interactive_context(
            grpc_context=cast(grpc.ServicerContext, MockGrpcContext()),
            user_id=None,
            is_api_key=False,
            token=None,
            localization=LocalizationContext.en_utc(),
        )
        log_event(context, session, "account.signup_initiated", {"has_invite_code": False})

    with session_scope() as session:
        events = _get_events(session, "account.signup_initiated")
        assert len(events) == 1
        assert events[0].user_id is None
        assert events[0].properties == {"has_invite_code": False}


def test_log_event_complex_properties(db):
    """Properties dict with various types is stored as JSONB correctly."""
    user, token = generate_user()

    props = {
        "string_val": "hello",
        "int_val": 42,
        "float_val": 3.14,
        "bool_val": True,
        "none_val": None,
        "list_val": [1, 2, 3],
        "nested": {"a": 1, "b": "two"},
    }

    with session_scope() as session:
        context = make_interactive_context(
            grpc_context=cast(grpc.ServicerContext, MockGrpcContext()),
            user_id=user.id,
            is_api_key=False,
            token=token,
            localization=LocalizationContext.en_utc(),
        )
        log_event(context, session, "test.complex", props)

    with session_scope() as session:
        events = _get_events(session, "test.complex")
        assert len(events) == 1
        assert events[0].properties == props


def test_log_event_empty_properties(db):
    """Empty properties dict is stored correctly."""
    user, token = generate_user()

    with session_scope() as session:
        context = make_interactive_context(
            grpc_context=cast(grpc.ServicerContext, MockGrpcContext()),
            user_id=user.id,
            is_api_key=False,
            token=token,
            localization=LocalizationContext.en_utc(),
        )
        log_event(context, session, "account.logout", {})

    with session_scope() as session:
        events = _get_events(session, "account.logout")
        assert len(events) == 1
        assert events[0].properties == {}


def test_log_event_multiple_events(db):
    """Multiple events are stored independently."""
    user, token = generate_user()

    with session_scope() as session:
        context = make_interactive_context(
            grpc_context=cast(grpc.ServicerContext, MockGrpcContext()),
            user_id=user.id,
            is_api_key=False,
            token=token,
            localization=LocalizationContext.en_utc(),
        )
        log_event(context, session, "test.first", {"n": 1})
        log_event(context, session, "test.second", {"n": 2})
        log_event(context, session, "test.first", {"n": 3})

    with session_scope() as session:
        all_events = _get_events(session)
        assert len(all_events) == 3

        first_events = _get_events(session, "test.first")
        assert len(first_events) == 2
        assert first_events[0].properties == {"n": 1}
        assert first_events[1].properties == {"n": 3}

        second_events = _get_events(session, "test.second")
        assert len(second_events) == 1
        assert second_events[0].properties == {"n": 2}


# ===== Integration tests: auth events =====


def test_signup_flow_creates_events(db):
    """Full signup flow creates signup_initiated, signup_email_verified and signup_completed events sharing a flow id."""
    with auth_api_session() as (auth_api, metadata_interceptor):
        res = auth_api.SignupFlow(
            auth_pb2.SignupFlowReq(
                basic=auth_pb2.SignupBasic(name="testing", email="email@couchers.org.invalid"),
            )
        )

    flow_token = res.flow_token

    with session_scope() as session:
        events = _get_events(session, "account.signup_initiated")
        assert len(events) == 1
        assert events[0].properties["has_invite_code"] is False
        flow_id = session.execute(select(SignupFlow.id).where(SignupFlow.flow_token == flow_token)).scalar_one()
        assert events[0].properties["signup_flow_id"] == flow_id

    # complete signup: get email token, verify, fill account, etc.
    with session_scope() as session:
        flow = session.execute(select(SignupFlow).where(SignupFlow.flow_token == flow_token)).scalar_one()
        email_token = flow.email_token

    with auth_api_session() as (auth_api, metadata_interceptor):
        auth_api.SignupFlow(
            auth_pb2.SignupFlowReq(
                flow_token=flow_token,
                email_token=email_token,
            )
        )

    with session_scope() as session:
        events = _get_events(session, "account.signup_email_verified")
        assert len(events) == 1
        assert events[0].properties == {"signup_flow_id": flow_id}

    with auth_api_session() as (auth_api, metadata_interceptor):
        auth_api.SignupFlow(
            auth_pb2.SignupFlowReq(
                flow_token=flow_token,
                accept_community_guidelines=wrappers_pb2.BoolValue(value=True),
            )
        )

    with auth_api_session() as (auth_api, metadata_interceptor):
        auth_api.SignupFlow(
            auth_pb2.SignupFlowReq(
                flow_token=flow_token,
                account=auth_pb2.SignupAccount(
                    username="frodo",
                    password="a very insecure password",
                    birthdate="1970-01-01",
                    gender="Bot",
                    hosting_status=api_pb2.HOSTING_STATUS_MAYBE,
                    city="New York City",
                    lat=40.7331,
                    lng=-73.9778,
                    radius=500,
                    accept_tos=True,
                ),
            )
        )

    with auth_api_session() as (auth_api, metadata_interceptor):
        res = auth_api.SignupFlow(
            auth_pb2.SignupFlowReq(
                flow_token=flow_token,
                motivations=auth_pb2.SignupMotivations(motivations=["surfing"]),
            )
        )

    assert res.HasField("auth_res")
    user_id = res.auth_res.user_id

    with session_scope() as session:
        events = _get_events(session, "account.signup_completed")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == user_id
        assert e.properties["gender"] == "Bot"
        assert e.properties["hosting_status"] is not None
        assert e.properties["city"] == "New York City"
        assert e.properties["has_invite_code"] is False
        assert isinstance(e.properties["signup_duration_s"], (int, float))
        assert "filled_contributor_form" in e.properties
        assert e.properties["signup_flow_id"] == flow_id


def test_login_creates_event(db):
    """Login creates account.login event with gender and remember_device."""
    user, token = generate_user(hashed_password=hash_password("password123"))

    with auth_api_session() as (auth_api, metadata_interceptor):
        auth_api.Authenticate(
            auth_pb2.AuthReq(
                user=user.username,
                password="password123",
                remember_device=True,
            )
        )

    with session_scope() as session:
        events = _get_events(session, "account.login")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == user.id
        assert e.properties["gender"] == user.gender
        assert e.properties["remember_device"] is True


def test_logout_creates_event(db):
    """Logout creates account.logout event."""
    user, token = generate_user()

    with auth_api_session() as (auth_api, metadata_interceptor):
        auth_api.Deauthenticate(empty_pb2.Empty(), metadata=(("cookie", f"couchers-sesh={token}"),))

    with session_scope() as session:
        events = _get_events(session, "account.logout")
        assert len(events) == 1
        assert events[0].user_id == user.id
        assert events[0].properties == {}


def test_beta_features_opt_in_creates_event_only_on_change(db):
    user, token = generate_user()

    with account_session(token) as account:
        account.SetBetaFeaturesOptIn(account_pb2.SetBetaFeaturesOptInReq(beta_features_opt_in=True))
        account.SetBetaFeaturesOptIn(account_pb2.SetBetaFeaturesOptInReq(beta_features_opt_in=True))
        account.SetBetaFeaturesOptIn(account_pb2.SetBetaFeaturesOptInReq(beta_features_opt_in=False))

    with session_scope() as session:
        events = _get_events(session, "account.beta_features_opt_in_changed")
        assert [e.user_id for e in events] == [user.id, user.id]
        assert [e.properties for e in events] == [{"opted_in": True}, {"opted_in": False}]


# ===== Integration tests: host request events =====


def test_host_request_created_event(db):
    """Creating a host request logs host_request.created with full context."""
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user(
        city="Berlin",
        geom=create_coordinate(52.5200, 13.4050),
        geom_radius=200,
    )

    from_date = today() + timedelta(days=2)
    to_date = today() + timedelta(days=5)

    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, from_date=from_date, to_date=to_date
    )

    with session_scope() as session:
        events = _get_events(session, "host_request.created")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == surfer_user.id
        assert e.properties["host_request_id"] == host_request_id
        assert e.properties["host_id"] == host_user.id
        assert e.properties["surfer_gender"] == surfer_user.gender
        assert e.properties["host_gender"] == host_user.gender
        assert e.properties["city"] == "Berlin"
        assert e.properties["from_date"] == str(from_date)
        assert e.properties["to_date"] == str(to_date)
        assert e.properties["nights"] == 3
        assert e.properties["proposal_kind"] == "request"
        assert e.properties["public_trip_id"] is None


def test_host_request_created_event_for_public_trip_offer(db):
    traveler, _ = generate_user()
    host, host_token = generate_user()

    trip_id = _create_public_trip(traveler.id, today() + timedelta(days=10), today() + timedelta(days=20))
    host_request_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)

    with session_scope() as session:
        events = _get_events(session, "host_request.created")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == host.id
        assert e.properties["host_request_id"] == host_request_id
        assert e.properties["surfer_id"] == traveler.id
        assert e.properties["host_id"] == host.id
        assert e.properties["proposal_kind"] == "invitation"
        assert e.properties["public_trip_id"] == trip_id


def test_host_request_dates_changed_event(db, frozen_timewarp: FrozenTimewarp):
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, tzinfo=UTC))
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, host_token = generate_user()

    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host.id, from_date="2000-01-02", to_date="2000-01-04", approve_by=moderator
    )
    requests_api.respond_host_request(
        token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    requests_api.change_host_request_dates(
        token=surfer_token, host_request_id=host_request_id, from_date="2000-01-03", to_date="2000-01-05"
    )

    with session_scope() as session:
        events = _get_events(session, "host_request.dates_changed")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == surfer.id
        assert e.properties["host_request_id"] == host_request_id
        assert e.properties["surfer_id"] == surfer.id
        assert e.properties["host_id"] == host.id
        assert e.properties["old_from_date"] == "2000-01-02"
        assert e.properties["old_to_date"] == "2000-01-04"
        assert e.properties["from_date"] == "2000-01-03"
        assert e.properties["to_date"] == "2000-01-05"
        assert e.properties["old_status"] == "accepted"
        assert e.properties["status"] == "pending"


def test_host_request_status_change_events(db):
    """Accepting a host request logs event with both parties' info."""
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user(
        city="Berlin",
        geom=create_coordinate(52.5200, 13.4050),
        geom_radius=200,
    )

    from_date = today() + timedelta(days=2)
    to_date = today() + timedelta(days=5)

    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, from_date=from_date, to_date=to_date, approve_by=moderator
    )

    # Host accepts
    requests_api.respond_host_request(
        token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    with session_scope() as session:
        events = _get_events(session, "host_request.accepted")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == host_user.id
        assert e.properties["host_request_id"] == host_request_id
        assert e.properties["surfer_id"] == surfer_user.id
        assert e.properties["host_id"] == host_user.id
        assert e.properties["surfer_gender"] == surfer_user.gender
        assert e.properties["host_gender"] == host_user.gender
        assert e.properties["from_date"] == str(from_date)
        assert e.properties["to_date"] == str(to_date)
        assert e.properties["host_city"] == "Berlin"
        assert e.properties["proposal_kind"] == "request"

    # Surfer confirms
    requests_api.respond_host_request(
        token=surfer_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    )

    with session_scope() as session:
        events = _get_events(session, "host_request.confirmed")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == surfer_user.id
        assert e.properties["surfer_id"] == surfer_user.id
        assert e.properties["host_id"] == host_user.id
        assert e.properties["surfer_gender"] == surfer_user.gender
        assert e.properties["host_gender"] == host_user.gender


def test_host_request_rejected_event(db):
    """Declining a host request logs event."""
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user(
        city="Paris",
        geom=create_coordinate(48.8566, 2.3522),
        geom_radius=200,
    )

    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )

    requests_api.respond_host_request(
        token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )

    with session_scope() as session:
        events = _get_events(session, "host_request.rejected")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == host_user.id
        assert e.properties["surfer_id"] == surfer_user.id
        assert e.properties["host_id"] == host_user.id
        assert e.properties["host_city"] == "Paris"


def test_host_request_cancelled_event(db):
    """Cancelling a host request logs event."""
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user(
        geom=create_coordinate(52.5200, 13.4050),
        geom_radius=200,
    )

    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )

    requests_api.respond_host_request(
        token=surfer_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )

    with session_scope() as session:
        events = _get_events(session, "host_request.cancelled")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == surfer_user.id
        assert e.properties["surfer_id"] == surfer_user.id
        assert e.properties["host_id"] == host_user.id


def test_host_request_message_event(db):
    """Sending a message in a host request logs event with role."""
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user(
        geom=create_coordinate(52.5200, 13.4050),
        geom_radius=200,
    )

    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )

    # Host sends a message
    requests_api.send_host_request_message(token=host_token, host_request_id=host_request_id, text="Welcome!")

    with session_scope() as session:
        events = _get_events(session, "host_request.message_sent")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == host_user.id
        assert e.properties["host_request_id"] == host_request_id
        assert e.properties["role"] == "host"
        assert e.properties["surfer_id"] == surfer_user.id
        assert e.properties["host_id"] == host_user.id

    # Surfer sends a message
    requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="Thanks!")

    with session_scope() as session:
        events = _get_events(session, "host_request.message_sent")
        assert len(events) == 2
        e = events[1]
        assert e.user_id == surfer_user.id
        assert e.properties["role"] == "surfer"


# ===== Integration tests: messaging events =====


def test_send_message_creates_event(db):
    """Sending a direct message creates a message.sent event."""
    sender_user, sender_token = generate_user()
    recipient_user, recipient_token = generate_user()
    make_friends(sender_user, recipient_user)

    group_chat_id = conversations_api.send_direct_message(
        token=sender_token, recipient_user_id=recipient_user.id, text="Hello friend!"
    )

    with session_scope() as session:
        events = _get_events(session, "message.sent")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == sender_user.id
        assert e.properties["group_chat_id"] == group_chat_id
        assert e.properties["is_dm"] is True
        assert e.properties["recipient_id"] == recipient_user.id


def test_create_group_chat_event(db):
    """Creating a group chat creates a group_chat.created event."""
    creator_user, creator_token = generate_user()
    user2, token2 = generate_user()
    user3, token3 = generate_user()
    make_friends(creator_user, user2)
    make_friends(creator_user, user3)

    res = conversations_api.create_group_chat(
        token=creator_token, recipient_user_ids=[user2.id, user3.id], title="Test Group"
    )

    with session_scope() as session:
        events = _get_events(session, "group_chat.created")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == creator_user.id
        assert e.properties["group_chat_id"] == res.group_chat_id
        assert e.properties["is_dm"] is False
        assert e.properties["recipient_count"] == 2


# ===== Integration tests: friendship events =====


def test_friendship_request_events(db):
    """Friend request lifecycle creates appropriate events."""
    moderator = Moderator()
    from_user, from_token = generate_user()
    to_user, to_token = generate_user()

    # Send friend request
    with api_session(from_token) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=to_user.id))

    with session_scope() as session:
        events = _get_events(session, "friendship.request_sent")
        assert len(events) == 1
        assert events[0].user_id == from_user.id
        assert events[0].properties["to_user_id"] == to_user.id

    # Approve and accept friend request
    with session_scope() as session:
        fr = session.execute(select(FriendRelationship)).scalar_one()
        fr_id = fr.id

    moderator.approve_friend_request(fr_id)

    with api_session(to_token) as api:
        api.RespondFriendRequest(api_pb2.RespondFriendRequestReq(friend_request_id=fr_id, accept=True))

    with session_scope() as session:
        events = _get_events(session, "friendship.request_responded")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == to_user.id
        assert e.properties["from_user_id"] == from_user.id
        assert e.properties["accepted"] is True

    # Remove friend
    with api_session(from_token) as api:
        api.RemoveFriend(api_pb2.RemoveFriendReq(user_id=to_user.id))

    with session_scope() as session:
        events = _get_events(session, "friendship.removed")
        assert len(events) == 1
        assert events[0].user_id == from_user.id
        assert events[0].properties["other_user_id"] == to_user.id


def test_friendship_cancel_event(db):
    """Cancelling a friend request creates event."""
    moderator = Moderator()
    from_user, from_token = generate_user()
    to_user, to_token = generate_user()

    with api_session(from_token) as api:
        api.SendFriendRequest(api_pb2.SendFriendRequestReq(user_id=to_user.id))

    with session_scope() as session:
        fr = session.execute(select(FriendRelationship)).scalar_one()
        fr_id = fr.id

    with api_session(from_token) as api:
        api.CancelFriendRequest(api_pb2.CancelFriendRequestReq(friend_request_id=fr_id))

    with session_scope() as session:
        events = _get_events(session, "friendship.request_cancelled")
        assert len(events) == 1
        assert events[0].properties["to_user_id"] == to_user.id


# ===== Integration tests: reporting events =====


def test_report_creates_event(db):
    """Reporting content creates content.reported event with full context."""
    reporter_user, reporter_token = generate_user()
    reported_user, reported_token = generate_user()

    reporting_api.report(
        token=reporter_token,
        reason="spam",
        description="This is spam",
        content_ref="comment/456",
        author_user=reported_user.username,
        user_agent="TestAgent/1.0",
        page="https://couchers.org/profile/123",
    )

    with session_scope() as session:
        events = _get_events(session, "content.reported")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == reporter_user.id
        assert e.properties["author_user_id"] == reported_user.id
        assert e.properties["reason"] == "spam"
        assert e.properties["content_ref"] == "comment/456"
        assert e.properties["page"] == "https://couchers.org/profile/123"


# ===== Integration tests: search events =====


def test_search_creates_event(db):
    """User search creates search.performed event with search parameters."""
    user, token = generate_user()

    search_api.user_search_v2(token=token)

    with session_scope() as session:
        events = _get_events(session, "search.performed")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == user.id
        assert e.properties["has_query"] is False
        assert e.properties["has_filters"] is False
        assert "total_items" in e.properties
        assert e.properties["search_in"] is None


def test_search_v2_creates_event(db):
    user, token = generate_user()

    search_api.user_search_v2(
        token=token,
        query="paris",
        search_in_rectangle=search_pb2.RectArea(lat_min=0, lat_max=1, lng_min=0, lng_max=1),
        only_with_references=True,
        age_min=25,
        accepts_pets=False,
        page_size=10,
    )

    with session_scope() as session:
        events = _get_events(session, "search.performed")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == user.id
        assert e.properties["has_query"] is True
        assert e.properties["has_filters"] is True
        assert e.properties["filters"] == ["accepts_pets", "age_min", "only_with_references"]
        assert e.properties["is_selection"] is False
        assert e.properties["has_page_token"] is False
        assert e.properties["total_items"] == 0
        assert e.properties["search_in"] == "search_in_rectangle"


def test_search_v2_selection_event(db):
    user, token = generate_user()
    other1, _ = generate_user()
    other2, _ = generate_user()
    deleted, _ = generate_user(delete_user=True)
    refresh_materialized_views_rapid(empty_pb2.Empty())
    refresh_materialized_views(empty_pb2.Empty())

    search_api.user_search_v2(token=token, exactly_user_ids=[other2.id, deleted.id, other1.id])

    with session_scope() as session:
        events = _get_events(session, "search.performed")
        assert len(events) == 1
        e = events[0]
        assert e.properties["is_selection"] is True
        assert e.properties["has_filters"] is False
        assert e.properties["filters"] == []
        assert e.properties["user_ids"] == [other2.id, other1.id]


# ===== Integration tests: reference events =====


def test_friend_reference_event(db):
    """Writing a friend reference creates reference.friend_written event."""
    from_user, from_token = generate_user()
    to_user, to_token = generate_user()
    make_friends(from_user, to_user)

    references_api.write_friend_reference(
        token=from_token,
        to_user_id=to_user.id,
        text="Great person!",
        rating=0.9,
        was_appropriate=True,
    )

    with session_scope() as session:
        events = _get_events(session, "reference.friend_written")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == from_user.id
        assert e.properties["to_user_id"] == to_user.id
        assert e.properties["rating"] == pytest.approx(0.9)
        assert e.properties["was_appropriate"] is True


# ===== Integration tests: event (calendar) events =====


def test_event_created_event(db):
    """Creating an event logs event.created with community info."""
    user, token = generate_user()

    with session_scope() as session:
        create_community(session, 0, 2, "Community", [user], [], None)

    events_api.create_event(token=token)

    with session_scope() as session:
        events = _get_events(session, "event.created")
        assert len(events) == 1
        e = events[0]
        assert e.user_id == user.id
        assert e.properties["event_id"] is not None
        assert e.properties["occurrence_id"] is not None
        assert e.properties["parent_community_id"] is not None
        assert e.properties["parent_community_name"] is not None


# ===== Integration tests: password change =====


def test_password_change_event(db):
    """Changing password creates account.password_changed event."""
    user, token = generate_user(hashed_password=hash_password("oldpassword"))

    with account_session(token) as api:
        api.ChangePasswordV2(
            account_pb2.ChangePasswordV2Req(
                old_password="oldpassword",
                new_password="a new very secure password",
            )
        )

    with session_scope() as session:
        events = _get_events(session, "account.password_changed")
        assert len(events) == 1
        assert events[0].user_id == user.id
        assert events[0].properties == {}


# ===== Test that events don't leak across tests =====


def test_no_stale_events(db):
    """Verify the database is clean - no events from previous tests."""
    with session_scope() as session:
        events = _get_events(session)
        assert len(events) == 0
