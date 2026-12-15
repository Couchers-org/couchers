import html
import re
from datetime import date, timedelta
from unittest.mock import DEFAULT, patch
from urllib.parse import parse_qs, urlparse

import grpc
import pytest
from google.protobuf import empty_pb2, wrappers_pb2
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy_utils import refresh_materialized_view

from couchers.constants import PUBLIC_TRIP_OFFER_MIN_LENGTH_UTF16
from couchers.crypto import b64decode
from couchers.db import session_scope
from couchers.jobs.handlers import send_host_request_reminders, send_request_notifications
from couchers.materialized_views import UserResponseRate
from couchers.models import (
    ActivenessProbe,
    ActivenessProbeStatus,
    Cluster,
    ClusterRole,
    ClusterSubscription,
    HostingStatus,
    HostRequest,
    HostRequestFeedback,
    HostRequestQuality,
    HostRequestStatus,
    Message,
    MessageType,
    ModerationObjectType,
    ModerationState,
    ModerationVisibility,
    Node,
    NodeType,
    Notification,
    RateLimitAction,
    RateLimitViolation,
    User,
)
from couchers.models.logging import EventLog
from couchers.models.notifications import NotificationTopicAction
from couchers.models.public_trips import PublicTrip, PublicTripStatus
from couchers.proto import (
    api_pb2,
    auth_pb2,
    messages_pb2,
    notifications_pb2,
    requests_pb2,
)
from couchers.proto.internal import unsubscribe_pb2
from couchers.rate_limits.definitions import RATE_LIMIT_DEFINITIONS, RATE_LIMIT_HOURS
from couchers.utils import create_coordinate, create_polygon_lat_lng, now, to_multi, today
from tests.fixtures.api import notifications as notifications_api
from tests.fixtures.api import public_trips as public_trips_api
from tests.fixtures.api import requests as requests_api
from tests.fixtures.db import backdate_conversations, generate_user, make_user_block
from tests.fixtures.feature_flags import FeatureFlags
from tests.fixtures.misc import EmailCollector, Moderator, PushCollector
from tests.fixtures.rpc_errors import expect_rpc_error
from tests.fixtures.sessions import api_session, auth_api_session
from tests.fixtures.timewarp import FrozenTimewarp
from tests.test_public_trips import _create_trip_directly, _make_node


def test_create_request(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    hosting_city = "Morningside Heights, New York City"
    hosting_lat = 40.8086
    hosting_lng = -73.9616
    hosting_radius = 500
    host_user, host_token = generate_user(
        city=hosting_city,
        geom=create_coordinate(hosting_lat, hosting_lng),
        geom_radius=hosting_radius,
    )

    today_plus_2 = today() + timedelta(days=2)
    today_plus_3 = today() + timedelta(days=3)
    today_minus_2 = today() - timedelta(days=2)
    today_minus_3 = today() - timedelta(days=3)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Can't request hosting from yourself."):
        requests_api.create_host_request(token=surfer_token, host_user_id=surfer_user.id)

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that user."):
        requests_api.create_host_request(token=surfer_token, host_user_id=999)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "From date can't be after to date."):
        requests_api.create_host_request(
            token=surfer_token, host_user_id=host_user.id, from_date=today_plus_3, to_date=today_plus_2
        )

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "From date must be today or later."):
        requests_api.create_host_request(
            token=surfer_token, host_user_id=host_user.id, from_date=today_minus_3, to_date=today_plus_2
        )

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "From date can't be after to date."):
        requests_api.create_host_request(
            token=surfer_token, host_user_id=host_user.id, from_date=today_plus_2, to_date=today_minus_2
        )

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Invalid date."):
        requests_api.create_host_request(
            token=surfer_token, host_user_id=host_user.id, from_date="2020-00-06", to_date=today_minus_2
        )

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Host request cannot be shorter than 250 characters."):
        requests_api.create_host_request(token=surfer_token, host_user_id=host_user.id, text="Too short.")

    requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        text="Test request",
        pad_text_to_valid_length=True,
        approve_by=moderator,
    )

    host_requests = requests_api.list_host_requests(token=surfer_token, only_sent=True).host_requests

    assert len(host_requests) == 1
    hr = host_requests[0]

    assert hr.latest_message.text.text.startswith("Test request")

    assert hr.hosting_city == hosting_city
    assert round(hr.hosting_lat, 4) == hosting_lat
    assert round(hr.hosting_lng, 4) == hosting_lng
    assert hr.hosting_radius == hosting_radius

    today_ = today()
    today_plus_one_year = today_ + timedelta(days=365)
    today_plus_one_year_plus_2 = today_plus_one_year + timedelta(days=2)
    today_plus_one_year_plus_3 = today_plus_one_year + timedelta(days=3)
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "The start date must be within one year from today."):
        requests_api.create_host_request(
            token=surfer_token,
            host_user_id=host_user.id,
            from_date=today_plus_one_year_plus_2,
            to_date=today_plus_one_year_plus_3,
        )

    with expect_rpc_error(
        grpc.StatusCode.INVALID_ARGUMENT,
        "You cannot request to stay with someone for longer than one year.",
    ):
        requests_api.create_host_request(
            token=surfer_token,
            host_user_id=host_user.id,
            from_date=today_plus_2,
            to_date=today_plus_one_year_plus_3,
        )


def test_create_host_request_rejects_date_past_in_host_timezone(db, frozen_timewarp):
    # When the host's timezone has already rolled over to the next day, a
    # from_date of "today in UTC" is in the past from the host's perspective and
    # must be rejected. The frontend blocks this date before submission; the
    # backend enforces the same rule for consistency.
    # At 23:00 UTC, Helsinki (UTC+2) is already on 2000-01-01; requester submits 1999-12-31.
    frozen_timewarp.freeze_at("1999-12-31", "23:00")
    surfer_user, surfer_token = generate_user()
    # geom inside the fake Europe/Helsinki timezone polygon used in tests
    host_user, _ = generate_user(geom=create_coordinate(61, 25))

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        requests_api.create_host_request(
            token=surfer_token, host_user_id=host_user.id, from_date="1999-12-31", to_date="2000-01-03"
        )


def test_create_host_request_date_valid_when_host_behind_requester(db, frozen_timewarp):
    # Simulate the opposite timezone direction: at 23:00 UTC the host (America/New_York, UTC-5)
    # is still on 1999-12-31 while the requester (Europe/Helsinki, UTC+2) has already rolled
    # into 2000-01-01. A from_date of 2000-01-01 is "today" for the requester and "tomorrow"
    # for the host — must be accepted without issue.
    frozen_timewarp.freeze_at("1999-12-31", "23:00")
    # geom inside the fake Europe/Helsinki timezone polygon used in tests
    surfer_user, surfer_token = generate_user(geom=create_coordinate(61, 25))
    host_user, _ = generate_user()  # default geom resolves to America/New_York

    assert requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, from_date="2000-01-01", to_date="2000-01-05"
    )


def test_create_request_records_host_timezone(db, frozen_timewarp):
    moderator = Moderator()
    surfer, surfer_token = generate_user()  # default geom resolves to America/New_York
    # geom inside the fake Europe/Helsinki timezone polygon used in tests
    host, host_token = generate_user(geom=create_coordinate(61, 25))

    host_request_id = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host.id,
        approve_by=moderator,
    )

    get_res = requests_api.get_host_request(token=surfer_token, host_request_id=host_request_id)
    assert get_res.timezone == "Europe/Helsinki"

    # The host request timezone shouldn't change if the host then moves to a different timezone
    # Otherwise this would affect all historical host requests
    with api_session(host_token) as api:
        api.UpdateProfile(
            api_pb2.UpdateProfileReq(lat=wrappers_pb2.DoubleValue(value=0.01), lng=wrappers_pb2.DoubleValue(value=0.01))
        )
        assert api.GetUser(api_pb2.GetUserReq(user=host.username)).timezone != "Europe/Helsinki"

    get_res = requests_api.get_host_request(token=surfer_token, host_request_id=host_request_id)
    assert get_res.timezone == "Europe/Helsinki"


def test_create_request_duplicate_within_window(db):
    """A second request to the same host for overlapping dates inside the window is rejected, so a
    client that resends (or a user who re-taps Send) doesn't create a pile of duplicates."""
    surfer_user, surfer_token = generate_user()
    host_user, _ = generate_user()
    other_host_user, _ = generate_user()
    from_date = today() + timedelta(days=10)
    to_date = today() + timedelta(days=15)

    assert requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, from_date=from_date, to_date=to_date
    )

    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, lambda d: "past 3 hours" in d):
        requests_api.create_host_request(
            token=surfer_token, host_user_id=host_user.id, from_date=from_date, to_date=to_date
        )

    # partly overlapping dates are blocked too
    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        requests_api.create_host_request(
            token=surfer_token,
            host_user_id=host_user.id,
            from_date=to_date - timedelta(days=1),
            to_date=to_date + timedelta(days=5),
        )

    # a different host is unaffected
    assert requests_api.create_host_request(
        token=surfer_token, host_user_id=other_host_user.id, from_date=from_date, to_date=to_date
    )


def test_create_request_duplicate_window_allows_other_dates(db):
    """Only overlapping stays count as duplicates, including a stay starting the day another one
    ends."""
    surfer_user, surfer_token = generate_user()
    host_user, _ = generate_user()
    from_date = today() + timedelta(days=10)
    to_date = today() + timedelta(days=15)

    assert requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, from_date=from_date, to_date=to_date
    )

    assert requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, from_date=to_date, to_date=to_date + timedelta(days=5)
    )

    assert requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        from_date=from_date + timedelta(days=90),
        to_date=to_date + timedelta(days=90),
    )


def test_create_request_duplicate_allowed_after_window(db):
    surfer_user, surfer_token = generate_user()
    host_user, _ = generate_user()
    from_date = today() + timedelta(days=10)
    to_date = today() + timedelta(days=15)

    requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, from_date=from_date, to_date=to_date
    )
    backdate_conversations()

    assert requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, from_date=from_date, to_date=to_date
    )


def test_create_request_duplicate_window_ignores_public_trip_offers(db):
    """Offers on public trips are deduplicated per trip, so two offers to the same traveler for
    two different trips must both go through."""
    surfer, _ = generate_user()
    host, host_token = generate_user()

    trip_1_from = today() + timedelta(days=10)
    trip_1_to = today() + timedelta(days=20)
    trip_2_from = today() + timedelta(days=40)
    trip_2_to = today() + timedelta(days=50)
    trip_1_id = _create_public_trip(surfer.id, trip_1_from, trip_1_to)
    trip_2_id = _create_public_trip(surfer.id, trip_2_from, trip_2_to)

    assert public_trips_api.offer_to_host(token=host_token, trip_id=trip_1_id)

    assert public_trips_api.offer_to_host(token=host_token, trip_id=trip_2_id)

    # the window only counts non-trip requests, so trip offers don't block a plain request
    # even for dates they cover
    assert requests_api.create_host_request(
        token=host_token,
        host_user_id=surfer.id,
        from_date=trip_1_from + timedelta(days=2),
        to_date=trip_1_to - timedelta(days=2),
    )


def test_create_request_incomplete_profile(db):
    surfer_user, surfer_token = generate_user(complete_profile=False)
    host_user, _ = generate_user()
    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION,
        "You have to complete your profile before you can send a request.",
    ):
        requests_api.create_host_request(token=surfer_token, host_user_id=host_user.id)


def test_excessive_requests_are_reported(db, low_rate_limits, email_collector: EmailCollector):
    """Test that excessive host requests are first reported in a warning email and finally lead blocking of further requests."""
    user, token = generate_user()
    rate_limit_definition = RATE_LIMIT_DEFINITIONS[RateLimitAction.host_request]
    # Test warning email
    for _ in range(rate_limit_definition.warning_limit):
        host_user, _ = generate_user()
        requests_api.create_host_request(token=token, host_user_id=host_user.id)

    assert email_collector.count_for_reports() == 0
    host_user, _ = generate_user()
    requests_api.create_host_request(token=token, host_user_id=host_user.id)

    email = email_collector.pop_for_reports(last=True)
    assert email.plain.startswith(
        f"User {user.username} has sent {rate_limit_definition.warning_limit} host requests in the past {RATE_LIMIT_HOURS} hours."
    )

    # Test ban after exceeding HOST_REQUEST_HARD_LIMIT
    for _ in range(rate_limit_definition.hard_limit - rate_limit_definition.warning_limit - 1):
        host_user, _ = generate_user()
        requests_api.create_host_request(token=token, host_user_id=host_user.id)

    assert email_collector.count_for_reports() == 0

    host_user, _ = generate_user()
    with expect_rpc_error(
        grpc.StatusCode.RESOURCE_EXHAUSTED,
        "You have sent a lot of host requests in the past 24 hours. To avoid spam, you can't send any more for now.",
    ):
        requests_api.create_host_request(token=token, host_user_id=host_user.id)

    email = email_collector.pop_for_reports(last=True)
    assert email.plain.startswith(
        f"User {user.username} has sent {rate_limit_definition.hard_limit} host requests in the past {RATE_LIMIT_HOURS} hours."
    )
    assert "The user has been blocked from sending further host requests for now." in email.plain

    with session_scope() as session:
        assert session.execute(
            select(RateLimitViolation.is_hard_limit)
            .where(RateLimitViolation.user_id == user.id)
            .order_by(RateLimitViolation.id)
        ).scalars().all() == [False, True]

    # still blocked once the hard violation is on record, without reporting again
    host_user, _ = generate_user()
    with expect_rpc_error(grpc.StatusCode.RESOURCE_EXHAUSTED):
        requests_api.create_host_request(token=token, host_user_id=host_user.id)
    assert email_collector.count_for_reports() == 0


def add_message(db, text, author_id, conversation_id):
    with session_scope() as session:
        message = Message(
            conversation_id=conversation_id, author_id=author_id, text=text, message_type=MessageType.text
        )

        session.add(message)


def test_GetHostRequest(db):
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    other_user, other_token = generate_user()
    host_request_id = requests_api.create_host_request(token=surfer_token, host_user_id=host_user.id)

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that host request."):
        requests_api.get_host_request(token=surfer_token, host_request_id=999)

    requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="Test message 1")

    res = requests_api.get_host_request(token=surfer_token, host_request_id=host_request_id)
    assert res.latest_message.text.text == "Test message 1"
    assert res.response_deadline.ToDatetime() - res.created.ToDatetime() == timedelta(hours=96)


def test_ListHostRequests(db):
    moderator = Moderator()
    user1, token1 = generate_user()
    user2, token2 = generate_user()
    user3, token3 = generate_user()
    host_request_1 = requests_api.create_host_request(
        token=token1, host_user_id=user2.id, text="Test request 1", pad_text_to_valid_length=True, approve_by=moderator
    )
    host_request_2 = requests_api.create_host_request(
        token=token1, host_user_id=user3.id, text="Test request 2", pad_text_to_valid_length=True, approve_by=moderator
    )

    res = requests_api.list_host_requests(token=token1, only_sent=True)
    assert res.no_more
    assert len(res.host_requests) == 2

    res = requests_api.list_host_requests(token=token2, only_received=True)
    assert res.no_more
    assert len(res.host_requests) == 1
    assert res.host_requests[0].latest_message.text.text.startswith("Test request 1")
    assert res.host_requests[0].surfer_user_id == user1.id
    assert res.host_requests[0].host_user_id == user2.id
    assert res.host_requests[0].status == messages_pb2.HOST_REQUEST_STATUS_PENDING

    add_message(db, "Test request 1 message 1", user2.id, host_request_1)
    add_message(db, "Test request 1 message 2", user2.id, host_request_1)
    add_message(db, "Test request 1 message 3", user2.id, host_request_1)

    res = requests_api.list_host_requests(token=token2, only_received=True)
    assert res.host_requests[0].latest_message.text.text == "Test request 1 message 3"

    requests_api.create_host_request(
        token=token2, host_user_id=user1.id, text="Test request 3", pad_text_to_valid_length=True, approve_by=moderator
    )

    add_message(db, "Test request 2 message 1", user1.id, host_request_2)
    add_message(db, "Test request 2 message 2", user3.id, host_request_2)

    res = requests_api.list_host_requests(token=token3, only_received=True)
    assert res.no_more
    assert len(res.host_requests) == 1
    assert res.host_requests[0].latest_message.text.text == "Test request 2 message 2"

    res = requests_api.list_host_requests(token=token1, only_received=True)
    assert len(res.host_requests) == 1

    res = requests_api.list_host_requests(token=token1)
    assert len(res.host_requests) == 3


def test_ListHostRequests_pagination_regression(db):
    """
    ListHostRequests was skipping a request when getting multiple pages
    """
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    host_request_1 = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        text="Test request 1",
        pad_text_to_valid_length=True,
        approve_by=moderator,
    )
    backdate_conversations()

    host_request_2 = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        text="Test request 2",
        pad_text_to_valid_length=True,
        approve_by=moderator,
    )
    backdate_conversations()

    host_request_3 = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        text="Test request 3",
        pad_text_to_valid_length=True,
        approve_by=moderator,
    )

    res = requests_api.list_host_requests(token=host_token, only_received=True)
    assert res.no_more
    assert len(res.host_requests) == 3
    assert res.host_requests[0].latest_message.text.text.startswith("Test request 3")
    assert res.host_requests[1].latest_message.text.text.startswith("Test request 2")
    assert res.host_requests[2].latest_message.text.text.startswith("Test request 1")

    requests_api.respond_host_request(
        token=host_token,
        host_request_id=host_request_2,
        status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED,
        text="Accepting host request 2",
    )
    requests_api.respond_host_request(
        token=host_token,
        host_request_id=host_request_1,
        status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED,
        text="Accepting host request 1",
    )
    requests_api.respond_host_request(
        token=host_token,
        host_request_id=host_request_3,
        status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED,
        text="Accepting host request 3",
    )

    res = requests_api.list_host_requests(token=host_token, only_received=True)
    assert res.no_more
    assert len(res.host_requests) == 3
    assert res.host_requests[0].latest_message.text.text == "Accepting host request 3"
    assert res.host_requests[1].latest_message.text.text == "Accepting host request 1"
    assert res.host_requests[2].latest_message.text.text == "Accepting host request 2"

    res = requests_api.list_host_requests(token=host_token, only_received=True, number=1)
    assert not res.no_more
    assert len(res.host_requests) == 1
    assert res.host_requests[0].latest_message.text.text == "Accepting host request 3"
    res = requests_api.list_host_requests(
        token=host_token, only_received=True, number=1, page_token=res.next_page_token
    )
    assert not res.no_more
    assert len(res.host_requests) == 1
    assert res.host_requests[0].latest_message.text.text == "Accepting host request 1"
    res = requests_api.list_host_requests(
        token=host_token, only_received=True, number=1, page_token=res.next_page_token
    )
    assert res.no_more
    assert len(res.host_requests) == 1
    assert res.host_requests[0].latest_message.text.text == "Accepting host request 2"


def test_ListHostRequests_sort_by_from_date(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    today_plus_2 = today() + timedelta(days=2)
    today_plus_3 = today() + timedelta(days=3)
    today_plus_5 = today() + timedelta(days=5)
    today_plus_7 = today() + timedelta(days=7)
    today_plus_10 = today() + timedelta(days=10)

    hr_late = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        from_date=today_plus_7,
        to_date=today_plus_10,
        approve_by=moderator,
    )
    hr_early = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        from_date=today_plus_2,
        to_date=today_plus_3,
        approve_by=moderator,
    )
    hr_mid = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        from_date=today_plus_5,
        to_date=today_plus_7,
        approve_by=moderator,
    )

    # default sort: latest message first (creation order reversed)
    res = requests_api.list_host_requests(token=host_token, only_received=True)
    assert res.no_more
    assert [r.host_request_id for r in res.host_requests] == [hr_mid, hr_early, hr_late]

    # from_date sort: ascending by travel date
    res = requests_api.list_host_requests(
        token=host_token, only_received=True, sort_by=requests_pb2.HOST_REQUEST_SORT_BY_FROM_DATE
    )
    assert res.no_more
    assert [r.host_request_id for r in res.host_requests] == [hr_early, hr_mid, hr_late]


def test_ListHostRequests_sort_by_from_date_pagination(db):
    """Pagination cursor correctly handles both different and identical from_dates."""
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    today_plus_2 = today() + timedelta(days=2)
    today_plus_3 = today() + timedelta(days=3)
    today_plus_5 = today() + timedelta(days=5)

    hr_a = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        from_date=today_plus_2,
        to_date=today_plus_3,
        approve_by=moderator,
    )
    backdate_conversations()

    # Same from_date as A — tiebreaker by conversation_id
    hr_b = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        from_date=today_plus_2,
        to_date=today_plus_3,
        approve_by=moderator,
    )
    backdate_conversations()

    hr_c = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        from_date=today_plus_5,
        to_date=today_plus_5 + timedelta(days=2),
        approve_by=moderator,
    )

    res = requests_api.list_host_requests(
        token=host_token, only_received=True, number=1, sort_by=requests_pb2.HOST_REQUEST_SORT_BY_FROM_DATE
    )
    assert not res.no_more
    assert len(res.host_requests) == 1
    assert res.host_requests[0].host_request_id == hr_a

    res = requests_api.list_host_requests(
        token=host_token,
        only_received=True,
        number=1,
        sort_by=requests_pb2.HOST_REQUEST_SORT_BY_FROM_DATE,
        page_token=res.next_page_token,
    )
    assert not res.no_more
    assert len(res.host_requests) == 1
    assert res.host_requests[0].host_request_id == hr_b

    res = requests_api.list_host_requests(
        token=host_token,
        only_received=True,
        number=1,
        sort_by=requests_pb2.HOST_REQUEST_SORT_BY_FROM_DATE,
        page_token=res.next_page_token,
    )
    assert res.no_more
    assert len(res.host_requests) == 1
    assert res.host_requests[0].host_request_id == hr_c


def test_ListHostRequests_active_filter(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()

    request_id = requests_api.create_host_request(token=surfer_token, host_user_id=host_user.id, approve_by=moderator)

    requests_api.respond_host_request(
        token=surfer_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )

    res = requests_api.list_host_requests(token=host_token, only_received=True)
    assert len(res.host_requests) == 1
    res = requests_api.list_host_requests(token=host_token, only_active=True)
    assert len(res.host_requests) == 0


def test_ListHostRequests_active_filter_excludes_past(db):
    """only_active must exclude requests whose end date has passed (regression test for <= bug)."""
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()

    request_id = requests_api.create_host_request(token=surfer_token, host_user_id=host_user.id, approve_by=moderator)

    requests_api.respond_host_request(
        token=host_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    # Future request is visible with only_active
    res = requests_api.list_host_requests(token=host_token, only_active=True)
    assert len(res.host_requests) == 1

    # Move dates into the past
    with session_scope() as session:
        hr = session.execute(select(HostRequest).where(HostRequest.conversation_id == request_id)).scalar_one()
        hr.from_date = today() - timedelta(days=3)
        hr.to_date = today() - timedelta(days=2)

    # Past request must be excluded by only_active
    res = requests_api.list_host_requests(token=host_token, only_active=True)
    assert len(res.host_requests) == 0

    # Still visible without the filter
    res = requests_api.list_host_requests(token=host_token, only_received=True)
    assert len(res.host_requests) == 1


def test_ListHostRequests_status_in_filter(db):
    """status_in must return only requests with the specified statuses."""
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    today_plus_2 = today() + timedelta(days=2)
    today_plus_3 = today() + timedelta(days=3)
    today_plus_4 = today() + timedelta(days=4)
    today_plus_5 = today() + timedelta(days=5)

    # Create a pending request
    requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        from_date=today_plus_2,
        to_date=today_plus_3,
        approve_by=moderator,
    )

    # Create an accepted request
    accepted_id = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        from_date=today_plus_4,
        to_date=today_plus_5,
        approve_by=moderator,
    )

    requests_api.respond_host_request(
        token=host_token, host_request_id=accepted_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    # Filter to accepted only
    res = requests_api.list_host_requests(token=host_token, status_in=[messages_pb2.HOST_REQUEST_STATUS_ACCEPTED])
    assert len(res.host_requests) == 1
    assert res.host_requests[0].status == messages_pb2.HOST_REQUEST_STATUS_ACCEPTED

    # Filter to pending only
    res = requests_api.list_host_requests(token=host_token, status_in=[messages_pb2.HOST_REQUEST_STATUS_PENDING])
    assert len(res.host_requests) == 1
    assert res.host_requests[0].status == messages_pb2.HOST_REQUEST_STATUS_PENDING

    # Filter to accepted + pending — both appear
    res = requests_api.list_host_requests(
        token=host_token,
        status_in=[
            messages_pb2.HOST_REQUEST_STATUS_ACCEPTED,
            messages_pb2.HOST_REQUEST_STATUS_PENDING,
        ],
    )
    assert len(res.host_requests) == 2

    # Filter to confirmed — none appear
    res = requests_api.list_host_requests(token=host_token, status_in=[messages_pb2.HOST_REQUEST_STATUS_CONFIRMED])
    assert len(res.host_requests) == 0

    # Empty status_in — all requests returned (no filter applied)
    res = requests_api.list_host_requests(token=host_token, only_received=True)
    assert len(res.host_requests) == 2


def test_RespondHostRequests(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    other_user, other_token = generate_user()

    request_id = requests_api.create_host_request(token=surfer_token, host_user_id=host_user.id, approve_by=moderator)

    # another user can't access
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that host request."):
        requests_api.respond_host_request(
            token=other_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
        )

    with expect_rpc_error(grpc.StatusCode.PERMISSION_DENIED, "You are not the host of this request."):
        requests_api.respond_host_request(
            token=surfer_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
        )

    # non existing id
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
        requests_api.respond_host_request(
            token=host_token, host_request_id=9999, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
        )

    # host can't confirm or cancel (host should accept/decline)
    with expect_rpc_error(grpc.StatusCode.PERMISSION_DENIED, "You can't set the host request status to that."):
        requests_api.respond_host_request(
            token=host_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
        )
    with expect_rpc_error(grpc.StatusCode.PERMISSION_DENIED, "You can't set the host request status to that."):
        requests_api.respond_host_request(
            token=host_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
        )

    requests_api.respond_host_request(
        token=host_token,
        host_request_id=request_id,
        status=messages_pb2.HOST_REQUEST_STATUS_DECLINED,
        text="Test decline message",
    )
    res = requests_api.get_host_request_messages(token=host_token, host_request_id=request_id)
    assert res.messages[0].text.text == "Test decline message"
    assert res.messages[1].WhichOneof("content") == "host_request_status_changed"
    assert res.messages[1].host_request_status_changed.status == messages_pb2.HOST_REQUEST_STATUS_DECLINED
    # should be able to move from declined -> accepted
    requests_api.respond_host_request(
        token=host_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    # can't make pending
    with expect_rpc_error(grpc.StatusCode.PERMISSION_DENIED, "You can't set the host request status to that."):
        requests_api.respond_host_request(
            token=surfer_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_PENDING
        )

    # can confirm then cancel
    requests_api.respond_host_request(
        token=surfer_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    )

    requests_api.respond_host_request(
        token=surfer_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )

    # can't confirm after having cancelled
    with expect_rpc_error(grpc.StatusCode.PERMISSION_DENIED, "You can't set the host request status to that."):
        requests_api.respond_host_request(
            token=surfer_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
        )

    # at this point there should be 7 messages
    # 2 for creation, 2 for the status change with message, 3 for the other status changed
    res = requests_api.get_host_request_messages(token=surfer_token, host_request_id=request_id)
    assert len(res.messages) == 7
    assert res.messages[0].host_request_status_changed.status == messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    assert res.messages[1].host_request_status_changed.status == messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    assert res.messages[2].host_request_status_changed.status == messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    assert res.messages[4].host_request_status_changed.status == messages_pb2.HOST_REQUEST_STATUS_DECLINED
    assert res.messages[6].WhichOneof("content") == "chat_created"


def test_change_host_request_dates_pending(db, frozen_timewarp: FrozenTimewarp):
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, tzinfo=UTC))
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, host_token = generate_user()
    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host.id, from_date="2000-01-02", to_date="2000-01-04", approve_by=moderator
    )

    requests_api.change_host_request_dates(
        token=surfer_token, host_request_id=host_request_id, from_date="2000-01-03", to_date="2000-01-05"
    )

    res = requests_api.get_host_request(token=host_token, host_request_id=host_request_id)
    assert res.from_date == "2000-01-03"
    assert res.to_date == "2000-01-05"
    assert res.status == messages_pb2.HOST_REQUEST_STATUS_PENDING


def test_change_host_request_dates_accepted_or_confirmed(db, frozen_timewarp: FrozenTimewarp):
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, tzinfo=UTC))
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, host_token = generate_user()
    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host.id, from_date="2000-01-02", to_date="2000-01-04", approve_by=moderator
    )

    # changing the dates of an accepted request makes it pending again
    requests_api.respond_host_request(
        token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )
    requests_api.change_host_request_dates(
        token=surfer_token, host_request_id=host_request_id, from_date="2000-01-03", to_date="2000-01-05"
    )

    res = requests_api.get_host_request(token=host_token, host_request_id=host_request_id)
    assert res.from_date == "2000-01-03"
    assert res.to_date == "2000-01-05"
    assert res.status == messages_pb2.HOST_REQUEST_STATUS_PENDING

    # same for a confirmed request
    requests_api.respond_host_request(
        token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )
    requests_api.respond_host_request(
        token=surfer_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    )
    requests_api.change_host_request_dates(
        token=surfer_token, host_request_id=host_request_id, from_date="2000-01-04", to_date="2000-01-06"
    )

    res = requests_api.get_host_request(token=host_token, host_request_id=host_request_id)
    assert res.from_date == "2000-01-04"
    assert res.to_date == "2000-01-06"
    assert res.status == messages_pb2.HOST_REQUEST_STATUS_PENDING


def test_change_host_request_dates_rejected(db, frozen_timewarp: FrozenTimewarp):
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, tzinfo=UTC))
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, host_token = generate_user()
    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host.id, from_date="2000-01-02", to_date="2000-01-04", approve_by=moderator
    )

    requests_api.respond_host_request(
        token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_REJECTED
    )
    requests_api.change_host_request_dates(
        token=surfer_token, host_request_id=host_request_id, from_date="2000-01-03", to_date="2000-01-05"
    )

    res = requests_api.get_host_request(token=host_token, host_request_id=host_request_id)
    assert res.from_date == "2000-01-03"
    assert res.to_date == "2000-01-05"
    assert res.status == messages_pb2.HOST_REQUEST_STATUS_REJECTED

    # the host can still accept the new dates
    requests_api.respond_host_request(
        token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    res = requests_api.get_host_request(token=host_token, host_request_id=host_request_id)
    assert res.from_date == "2000-01-03"
    assert res.to_date == "2000-01-05"
    assert res.status == messages_pb2.HOST_REQUEST_STATUS_ACCEPTED


def test_change_host_request_dates_cancelled(db, frozen_timewarp: FrozenTimewarp):
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, tzinfo=UTC))
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, _ = generate_user()
    host_request_id = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host.id,
        from_date="2000-01-02",
        to_date="2000-01-04",
        approve_by=moderator,
    )
    requests_api.respond_host_request(
        token=surfer_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )

    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION, "You can't change the dates of a cancelled host request."
    ):
        requests_api.change_host_request_dates(
            token=surfer_token,
            host_request_id=host_request_id,
            from_date="2000-01-03",
            to_date="2000-01-05",
        )


def test_change_host_request_dates_only_by_initiator(db, frozen_timewarp: FrozenTimewarp):
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, tzinfo=UTC))
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, host_token = generate_user()
    _, other_token = generate_user()
    host_request_id = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host.id,
        from_date="2000-01-02",
        to_date="2000-01-04",
        approve_by=moderator,
    )

    with expect_rpc_error(
        grpc.StatusCode.PERMISSION_DENIED, "Only the person who sent the host request can change its dates."
    ):
        requests_api.change_host_request_dates(
            token=host_token, host_request_id=host_request_id, from_date="2000-01-03", to_date="2000-01-05"
        )

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that host request."):
        requests_api.change_host_request_dates(
            token=other_token, host_request_id=host_request_id, from_date="2000-01-03", to_date="2000-01-05"
        )

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that host request."):
        requests_api.change_host_request_dates(
            token=surfer_token, host_request_id=9999, from_date="2000-01-03", to_date="2000-01-05"
        )


def test_change_host_request_dates_invalid_dates(db, frozen_timewarp: FrozenTimewarp):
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

    invalid_dates: list[tuple[str, str, str]] = [
        ("not a date", "2000-01-04", "Invalid date."),
        ("1999-12-30", "2000-01-04", "From date must be today or later."),
        ("2000-01-04", "2000-01-02", "From date can't be after to date."),
        ("2000-01-02", "2000-01-04", "The new dates are the same as the current ones."),
    ]
    for new_from_date, new_to_date, error in invalid_dates:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, error):
            requests_api.change_host_request_dates(
                token=surfer_token, host_request_id=host_request_id, from_date=new_from_date, to_date=new_to_date
            )


def test_change_host_request_dates_until_stay_starts(db, frozen_timewarp: FrozenTimewarp):
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, tzinfo=UTC))
    surfer, surfer_token = generate_user()
    # geom inside the fake Europe/Helsinki timezone polygon used in tests
    host, _ = generate_user(geom=create_coordinate(61, 25))
    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host.id, from_date="2000-01-02", to_date="2000-01-04"
    )

    # 23:59 on the 1st in Helsinki (UTC+2)
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, 21, 59, tzinfo=UTC))
    requests_api.change_host_request_dates(
        token=surfer_token, host_request_id=host_request_id, from_date="2000-01-02", to_date="2000-01-05"
    )

    # midnight on the 2nd in Helsinki, while it's still the 1st in UTC
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, 22, 0, tzinfo=UTC))
    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION, "You can't change the dates of a stay that has already started."
    ):
        requests_api.change_host_request_dates(
            token=surfer_token, host_request_id=host_request_id, from_date="2000-01-03", to_date="2000-01-05"
        )


def test_change_host_request_dates_disabled(db, frozen_timewarp: FrozenTimewarp, feature_flags: FeatureFlags):
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, tzinfo=UTC))
    moderator = Moderator()
    feature_flags.set("stay_date_changes_enabled", False)

    surfer, surfer_token = generate_user()
    host, _ = generate_user()
    host_request_id = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host.id,
        from_date="2000-01-02",
        to_date="2000-01-04",
        approve_by=moderator,
    )

    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, "Changing the dates of a stay is currently disabled."):
        requests_api.change_host_request_dates(
            token=surfer_token,
            host_request_id=host_request_id,
            from_date="2000-01-03",
            to_date="2000-01-05",
        )


def test_get_host_request_messages(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    conversation_id = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        text="Test request 1",
        pad_text_to_valid_length=True,
        approve_by=moderator,
    )

    add_message(db, "Test request 1 message 1", surfer_user.id, conversation_id)
    add_message(db, "Test request 1 message 2", surfer_user.id, conversation_id)
    add_message(db, "Test request 1 message 3", surfer_user.id, conversation_id)

    requests_api.respond_host_request(
        token=host_token, host_request_id=conversation_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    add_message(db, "Test request 1 message 4", host_user.id, conversation_id)
    add_message(db, "Test request 1 message 5", host_user.id, conversation_id)

    requests_api.respond_host_request(
        token=host_token, host_request_id=conversation_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )

    # 9 including initial message
    res = requests_api.get_host_request_messages(token=surfer_token, host_request_id=conversation_id)
    assert len(res.messages) == 9
    assert res.no_more

    res = requests_api.get_host_request_messages(token=surfer_token, host_request_id=conversation_id, number=3)
    assert not res.no_more
    assert len(res.messages) == 3
    assert res.messages[0].host_request_status_changed.status == messages_pb2.HOST_REQUEST_STATUS_DECLINED
    assert res.messages[0].WhichOneof("content") == "host_request_status_changed"
    assert res.messages[1].text.text == "Test request 1 message 5"
    assert res.messages[2].text.text == "Test request 1 message 4"

    res = requests_api.get_host_request_messages(
        token=surfer_token, host_request_id=conversation_id, last_message_id=res.messages[2].message_id, number=6
    )
    assert res.no_more
    assert len(res.messages) == 6
    assert res.messages[0].host_request_status_changed.status == messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    assert res.messages[0].WhichOneof("content") == "host_request_status_changed"
    assert res.messages[1].text.text == "Test request 1 message 3"
    assert res.messages[2].text.text == "Test request 1 message 2"
    assert res.messages[3].text.text == "Test request 1 message 1"
    assert res.messages[4].text.text.startswith("Test request 1")
    assert res.messages[5].WhichOneof("content") == "chat_created"


def test_SendHostRequestMessage(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    other_user, other_token = generate_user()
    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
        requests_api.send_host_request_message(token=surfer_token, host_request_id=999, text="Test message 1")

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Invalid message."):
        requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="")

    requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="Test message 1")
    res = requests_api.get_host_request_messages(token=surfer_token, host_request_id=host_request_id)
    assert res.messages[0].text.text == "Test message 1"
    assert res.messages[0].author_user_id == surfer_user.id

    # other user can't send
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that host request."):
        requests_api.send_host_request_message(
            token=other_token, host_request_id=host_request_id, text="Test message 2"
        )

    requests_api.send_host_request_message(token=host_token, host_request_id=host_request_id, text="Test message 2")
    res = requests_api.get_host_request_messages(token=host_token, host_request_id=host_request_id)
    # including 2 for creation control message and message
    assert len(res.messages) == 4
    assert res.messages[0].text.text == "Test message 2"
    assert res.messages[0].author_user_id == host_user.id

    # CAN send messages to a declined, confirmed or cancelled request, and for accepted
    requests_api.respond_host_request(
        token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )
    requests_api.send_host_request_message(token=host_token, host_request_id=host_request_id, text="Test message 3")

    requests_api.respond_host_request(
        token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    requests_api.respond_host_request(
        token=surfer_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    )
    requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="Test message 3")

    requests_api.respond_host_request(
        token=surfer_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )
    requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="Test message 3")


def test_get_updates(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    other_user, other_token = generate_user()
    host_request_id = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_user.id,
        text="Test message 0",
        pad_text_to_valid_length=True,
        approve_by=moderator,
    )

    requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="Test message 1")
    requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="Test message 2")
    requests_api.respond_host_request(
        token=surfer_token,
        host_request_id=host_request_id,
        status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED,
        text="Test message 3",
    )

    backdate_conversations()
    requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, text="Test message 4", pad_text_to_valid_length=True
    )

    messages_res = requests_api.get_host_request_messages(token=surfer_token, host_request_id=host_request_id)
    assert len(messages_res.messages) == 6
    assert messages_res.messages[0].text.text == "Test message 3"
    assert messages_res.messages[1].host_request_status_changed.status == messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    assert messages_res.messages[2].text.text == "Test message 2"
    assert messages_res.messages[3].text.text == "Test message 1"
    assert messages_res.messages[4].text.text.startswith("Test message 0")
    message_id_3 = messages_res.messages[0].message_id
    message_id_cancel = messages_res.messages[1].message_id
    message_id_2 = messages_res.messages[2].message_id
    message_id_1 = messages_res.messages[3].message_id
    message_id_0 = messages_res.messages[4].message_id

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        requests_api.get_host_request_updates(token=surfer_token, newest_message_id=0)

    res = requests_api.get_host_request_updates(token=surfer_token, newest_message_id=message_id_1)
    assert res.no_more
    assert len(res.updates) == 5
    assert res.updates[0].message.text.text == "Test message 2"
    assert res.updates[1].message.host_request_status_changed.status == messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    assert res.updates[1].status == messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    assert res.updates[2].message.text.text == "Test message 3"
    assert res.updates[3].message.WhichOneof("content") == "chat_created"
    assert res.updates[3].status == messages_pb2.HOST_REQUEST_STATUS_PENDING
    assert res.updates[4].message.text.text.startswith("Test message 4")

    res = requests_api.get_host_request_updates(token=surfer_token, newest_message_id=message_id_1, number=1)
    assert not res.no_more
    assert len(res.updates) == 1
    assert res.updates[0].message.text.text == "Test message 2"
    assert res.updates[0].status == messages_pb2.HOST_REQUEST_STATUS_CANCELLED

    # other user can't access
    res = requests_api.get_host_request_updates(token=other_token, newest_message_id=message_id_1)
    assert len(res.updates) == 0


def test_archive_host_request(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()

    host_request_id = requests_api.create_host_request(token=surfer_token, host_user_id=host_user.id)

    requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="Test message 1")
    requests_api.send_host_request_message(token=surfer_token, host_request_id=host_request_id, text="Test message 2")

    moderator.approve_host_request(host_request_id)

    # happy path archiving host request
    requests_api.respond_host_request(
        token=surfer_token,
        host_request_id=host_request_id,
        status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED,
        text="Test message 3",
    )
    res = requests_api.list_host_requests(token=surfer_token, only_sent=True)
    assert len(res.host_requests) == 1
    assert res.host_requests[0].status == messages_pb2.HOST_REQUEST_STATUS_CANCELLED

    # Verify is_archived is False before archiving
    host_request = requests_api.get_host_request(token=surfer_token, host_request_id=host_request_id)
    assert not host_request.is_archived

    requests_api.set_host_request_archive_status(token=surfer_token, host_request_id=host_request_id, is_archived=True)
    res = requests_api.list_host_requests(token=surfer_token, only_archived=True)
    assert len(res.host_requests) == 1

    # Verify is_archived is True after archiving
    host_request = requests_api.get_host_request(token=surfer_token, host_request_id=host_request_id)
    assert host_request.is_archived


def test_host_request_unseen_message_count(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()

    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )

    requests_api.send_host_request_message(
        token=surfer_token, host_request_id=host_request_id, text="and one more thing"
    )
    # sending marks your own messages seen
    res = requests_api.get_host_request(token=surfer_token, host_request_id=host_request_id)
    assert res.unseen_message_count == 0

    listed = requests_api.list_host_requests(token=host_token).host_requests[0]
    # the request's control message, its text, and the follow-up
    assert listed.unseen_message_count == 3
    assert requests_api.get_host_request(token=host_token, host_request_id=host_request_id).unseen_message_count == 3

    requests_api.mark_last_seen_host_request(
        token=host_token, host_request_id=host_request_id, last_seen_message_id=listed.latest_message.message_id
    )
    assert requests_api.list_host_requests(token=host_token).host_requests[0].unseen_message_count == 0
    assert requests_api.get_host_request(token=host_token, host_request_id=host_request_id).unseen_message_count == 0


def test_mark_last_seen(db):
    moderator = Moderator()
    user1, token1 = generate_user()
    user2, token2 = generate_user()
    user3, token3 = generate_user()
    host_request_id = requests_api.create_host_request(token=token1, host_user_id=user2.id, approve_by=moderator)
    backdate_conversations()

    host_request_id_2 = requests_api.create_host_request(token=token1, host_user_id=user2.id, approve_by=moderator)

    requests_api.send_host_request_message(token=token1, host_request_id=host_request_id, text="Test message 1")
    requests_api.send_host_request_message(token=token1, host_request_id=host_request_id, text="Test message 2")
    requests_api.respond_host_request(
        token=token1,
        host_request_id=host_request_id,
        status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED,
        text="Test message 3",
    )

    moderator.approve_host_request(host_request_id)
    moderator.approve_host_request(host_request_id_2)

    # test Ping unseen host request count, should be automarked after sending
    with api_session(token1) as api:
        assert api.Ping(api_pb2.PingReq()).unseen_received_host_request_count == 0
        assert api.Ping(api_pb2.PingReq()).unseen_sent_host_request_count == 0

    with api_session(token2) as api:
        assert api.Ping(api_pb2.PingReq()).unseen_received_host_request_count == 2
        assert api.Ping(api_pb2.PingReq()).unseen_sent_host_request_count == 0

    assert requests_api.list_host_requests(token=token2).host_requests[0].last_seen_message_id == 0

    requests_api.mark_last_seen_host_request(token=token2, host_request_id=host_request_id, last_seen_message_id=3)

    assert requests_api.list_host_requests(token=token2).host_requests[0].last_seen_message_id == 3

    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, "You can't unsee messages."):
        requests_api.mark_last_seen_host_request(token=token2, host_request_id=host_request_id, last_seen_message_id=1)

    # this will be used to test sent request notifications
    host_request_id_3 = requests_api.create_host_request(token=token2, host_user_id=user1.id, approve_by=moderator)

    # this should make id_2 all read
    requests_api.send_host_request_message(token=token2, host_request_id=host_request_id_2)

    with api_session(token2) as api:
        assert api.Ping(api_pb2.PingReq()).unseen_received_host_request_count == 1
        assert api.Ping(api_pb2.PingReq()).unseen_sent_host_request_count == 0

    # make sure sent and received count for unseen notifications
    requests_api.send_host_request_message(token=token1, host_request_id=host_request_id_3)

    with api_session(token2) as api:
        assert api.Ping(api_pb2.PingReq()).unseen_received_host_request_count == 1
        assert api.Ping(api_pb2.PingReq()).unseen_sent_host_request_count == 1


def _create_host_request_via_api(surfer_token: str, host_id: int, moderator) -> int:
    return requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    )


def _offer_to_host_via_api(host_token: str, trip_id: int, moderator) -> int:
    return public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)


def test_ping_role_based_counts_match_direction_without_offers(db):
    moderator = Moderator()
    host_user, host_token = generate_user()
    surfer_user, surfer_token = generate_user()

    # surfer_user requests to stay with host_user
    _create_host_request_via_api(surfer_token, host_user.id, moderator)

    with api_session(host_token) as api:
        res = api.Ping(api_pb2.PingReq())
        # with no public-trip offers, role-based counts equal the direction-based ones
        assert res.unseen_received_host_request_count == 1
        assert res.unseen_hosting_host_request_count == 1
        assert res.unseen_sent_host_request_count == 0
        assert res.unseen_surfing_host_request_count == 0
        assert res.unseen_public_trip_offer_count == 0


def test_ping_counts_public_trip_offer_by_role(db):
    moderator = Moderator()
    traveler, traveler_token = generate_user()
    host, host_token = generate_user()
    node_id = _make_node()
    trip_id = _create_trip_directly(traveler.id, node_id, today() + timedelta(days=5), today() + timedelta(days=10))

    request_id = _offer_to_host_via_api(host_token, trip_id, moderator)

    # the traveller (recipient) has the offer's create message unseen: counts as surfing + public-trip offer
    with api_session(traveler_token) as api:
        res = api.Ping(api_pb2.PingReq())
        assert res.unseen_surfing_host_request_count == 1
        assert res.unseen_public_trip_offer_count == 1
        assert res.unseen_hosting_host_request_count == 0

    # the traveller replies, so now the offering host has an unseen message under hosting
    requests_api.send_host_request_message(
        token=traveler_token, host_request_id=request_id, text="thanks for the offer"
    )

    with api_session(host_token) as api:
        res = api.Ping(api_pb2.PingReq())
        assert res.unseen_hosting_host_request_count == 1
        assert res.unseen_surfing_host_request_count == 0
        assert res.unseen_public_trip_offer_count == 0


def test_ping_public_trip_offer_count_gated_by_flag(db, feature_flags: FeatureFlags):
    moderator = Moderator()
    feature_flags.set("public_trips_enabled", True)

    traveler, traveler_token = generate_user()
    host, host_token = generate_user()
    node_id = _make_node()
    trip_id = _create_trip_directly(traveler.id, node_id, today() + timedelta(days=5), today() + timedelta(days=10))

    _offer_to_host_via_api(host_token, trip_id, moderator)

    feature_flags.set("public_trips_enabled", False)

    with api_session(traveler_token) as api:
        res = api.Ping(api_pb2.PingReq())
        # the dedicated offer count is gated off...
        assert res.unseen_public_trip_offer_count == 0
        # ...but the offer is a real conversation and still surfaces under surfing
        assert res.unseen_surfing_host_request_count == 1


def test_mark_last_seen_clears_notifications(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()

    host_request_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )

    def unseen_notification_count(user_id):
        with session_scope() as session:
            return session.execute(
                select(func.count())
                .select_from(Notification)
                .where(Notification.user_id == user_id)
                .where(Notification.key == str(host_request_id))
                .where(Notification.is_seen == False)
            ).scalar_one()

    assert unseen_notification_count(host_user.id) > 0

    requests_api.mark_last_seen_host_request(token=host_token, host_request_id=host_request_id, last_seen_message_id=1)

    assert unseen_notification_count(host_user.id) == 0

    with session_scope() as session:
        messages_event = session.execute(
            select(EventLog).where(EventLog.event_type == "messages.marked_seen")
        ).scalar_one()
        assert messages_event.properties == {
            "reason": "host_request_read",
            "host_request_id": host_request_id,
            "previous_last_seen_message_id": 0,
            "last_seen_message_id": 1,
        }


def test_response_rate(db):
    moderator = Moderator()
    surfer_user, surfer_token = generate_user()
    host_user, host_token = generate_user()
    deleted_user, deleted_token = generate_user(delete_user=True)

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")

    # deleted: not found
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that user."):
        requests_api.get_response_rate(token=surfer_token, user_id=deleted_user.id)

    # no requests: insufficient
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("insufficient_data")

    # send a request and back date it by 36 hours
    host_request_1 = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )
    backdate_conversations()
    with session_scope() as session:
        session.execute(
            select(Message)
            .where(Message.conversation_id == host_request_1)
            .where(Message.message_type == MessageType.chat_created)
        ).scalar_one().time = now() - timedelta(hours=36)
        refresh_materialized_view(session, "user_response_rates")

    # still insufficient
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("insufficient_data")

    # send a request and back date it by 35 hours
    host_request_2 = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )
    backdate_conversations()
    with session_scope() as session:
        session.execute(
            select(Message)
            .where(Message.conversation_id == host_request_2)
            .where(Message.message_type == MessageType.chat_created)
        ).scalar_one().time = now() - timedelta(hours=35)
        refresh_materialized_view(session, "user_response_rates")

    # still insufficient
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("insufficient_data")

    # send a request and back date it by 34 hours
    host_request_3 = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )
    backdate_conversations()
    with session_scope() as session:
        session.execute(
            select(Message)
            .where(Message.conversation_id == host_request_3)
            .where(Message.message_type == MessageType.chat_created)
        ).scalar_one().time = now() - timedelta(hours=34)
        refresh_materialized_view(session, "user_response_rates")

    # now low
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("low")

    # accept a host req
    requests_api.respond_host_request(
        token=host_token,
        host_request_id=host_request_2,
        status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED,
    )

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")

    # now some w p33 = 35h
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("some")
    assert res.some.response_time_p33.ToTimedelta() == timedelta(hours=35)

    # accept another host req
    requests_api.respond_host_request(
        token=host_token,
        host_request_id=host_request_3,
        status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED,
    )

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")

    # now most w p33 = 34h, p66 = 35h
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("most")
    assert res.most.response_time_p33.ToTimedelta() == timedelta(hours=34)
    assert res.most.response_time_p66.ToTimedelta() == timedelta(hours=35)

    # accept last host req
    requests_api.respond_host_request(
        token=host_token,
        host_request_id=host_request_1,
        status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED,
    )

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")

    # now all w p33 = 34h, p66 = 35h
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("almost_all")
    assert res.almost_all.response_time_p33.ToTimedelta() == timedelta(hours=34)
    assert res.almost_all.response_time_p66.ToTimedelta() == timedelta(hours=35)

    # send a request and back date it by 2 hours
    host_request_4 = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )
    backdate_conversations()
    with session_scope() as session:
        session.execute(
            select(Message)
            .where(Message.conversation_id == host_request_4)
            .where(Message.message_type == MessageType.chat_created)
        ).scalar_one().time = now() - timedelta(hours=2)
        refresh_materialized_view(session, "user_response_rates")

    # send a request and back date it by 4 hours
    host_request_5 = requests_api.create_host_request(
        token=surfer_token, host_user_id=host_user.id, approve_by=moderator
    )
    backdate_conversations()
    with session_scope() as session:
        session.execute(
            select(Message)
            .where(Message.conversation_id == host_request_5)
            .where(Message.message_type == MessageType.chat_created)
        ).scalar_one().time = now() - timedelta(hours=4)
        refresh_materialized_view(session, "user_response_rates")

    # now some w p33 = 35h
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("some")
    assert res.some.response_time_p33.ToTimedelta() == timedelta(hours=35)

    # accept host req
    requests_api.respond_host_request(
        token=host_token,
        host_request_id=host_request_5,
        status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED,
    )

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")

    # now most w p33 = 34h, p66 = 36h
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("most")
    assert res.most.response_time_p33.ToTimedelta() == timedelta(hours=34)
    assert res.most.response_time_p66.ToTimedelta() == timedelta(hours=36)

    # accept host req
    requests_api.respond_host_request(
        token=host_token,
        host_request_id=host_request_4,
        status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED,
    )

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")

    # now most w p33 = 4h, p66 = 35h
    res = requests_api.get_response_rate(token=surfer_token, user_id=host_user.id)
    assert res.HasField("almost_all")
    assert res.almost_all.response_time_p33.ToTimedelta() == timedelta(hours=4)
    assert res.almost_all.response_time_p66.ToTimedelta() == timedelta(hours=35)


def test_response_rate_ignores_public_trip_offers(db):
    moderator = Moderator()
    traveler, _ = generate_user()
    _, surfer_token = generate_user()
    node_id = _make_node()
    trip_id = _create_trip_directly(traveler.id, node_id, today() + timedelta(days=5), today() + timedelta(days=10))

    # the traveller leaves every offer on their trip unanswered
    for _ in range(3):
        _, host_token = generate_user()
        _offer_to_host_via_api(host_token, trip_id, moderator)

    # a regular request to the traveller as a host still counts
    _create_host_request_via_api(surfer_token, traveler.id, moderator)

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")
        response_rate = session.execute(
            select(UserResponseRate).where(UserResponseRate.user_id == traveler.id)
        ).scalar_one()
        assert response_rate.requests == 1
        assert response_rate.response_rate == 0


def test_response_rate_ignores_unanswered_requests_host_cant_see(db, frozen_timewarp):
    moderator = Moderator()
    host, host_token = generate_user()

    def request():
        surfer, surfer_token = generate_user()
        host_request_id = requests_api.create_host_request(
            token=surfer_token, host_user_id=host.id, approve_by=moderator
        )
        return surfer, host_request_id

    _, answered = request()
    request()
    banned_answered_surfer, banned_answered = request()
    banned_surfer, _ = request()
    shadowed_surfer, _ = request()

    frozen_timewarp.advance(timedelta(hours=2))
    for host_request_id in [answered, banned_answered]:
        requests_api.respond_host_request(
            token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
        )

    with session_scope() as session:
        session.execute(
            update(User).where(User.id.in_([banned_answered_surfer.id, banned_surfer.id])).values(banned_at=now())
        )
        session.execute(update(User).where(User.id == shadowed_surfer.id).values(shadowed_at=now()))

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")
        response_rate = session.execute(
            select(UserResponseRate).where(UserResponseRate.user_id == host.id)
        ).scalar_one()
        assert response_rate.requests == 3
        assert float(response_rate.response_rate) == pytest.approx(2 / 3)
        assert response_rate.response_time_33p == timedelta(hours=2)
        assert response_rate.response_time_66p == timedelta(hours=2)


def test_received_requests_28d(db):
    moderator = Moderator()
    host, host_token = generate_user()

    def request():
        surfer, surfer_token = generate_user()
        host_request_id = requests_api.create_host_request(
            token=surfer_token, host_user_id=host.id, approve_by=moderator
        )
        return surfer, host_request_id

    _, old_request = request()
    with session_scope() as session:
        session.execute(
            update(Message)
            .where(Message.conversation_id == old_request)
            .where(Message.message_type == MessageType.chat_created)
            .values(time=now() - timedelta(days=29))
        )
    _, answered = request()
    request()
    shadowed_surfer, shadowed_answered = request()
    # never approved, so the host never saw it
    _, surfer_token = generate_user()
    requests_api.create_host_request(token=surfer_token, host_user_id=host.id)

    for host_request_id in [answered, shadowed_answered]:
        requests_api.respond_host_request(
            token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
        )
    with session_scope() as session:
        session.execute(update(User).where(User.id == shadowed_surfer.id).values(shadowed_at=now()))
        session.add(ActivenessProbe(user_id=host.id))

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")
        response_rate = session.execute(
            select(UserResponseRate).where(UserResponseRate.user_id == host.id)
        ).scalar_one()
        assert response_rate.received_requests_28d == 2


def test_response96h(db, frozen_timewarp):
    moderator = Moderator()
    host, host_token = generate_user()
    spam_target, _ = generate_user()
    # far enough ahead that the host can still answer after five days
    from_date = today() + timedelta(days=30)

    def request(*, approve=True, recipient=host):
        surfer, surfer_token = generate_user()
        host_request_id = requests_api.create_host_request(
            token=surfer_token,
            host_user_id=recipient.id,
            from_date=from_date,
            approve_by=moderator if approve else None,
        )
        return surfer, surfer_token, host_request_id

    def reply(host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED):
        requests_api.respond_host_request(token=host_token, host_request_id=host_request_id, status=status)

    def cancel(surfer_token, host_request_id):
        requests_api.respond_host_request(
            token=surfer_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
        )

    def start_probe():
        with session_scope() as session:
            probe = ActivenessProbe(user_id=host.id)
            session.add(probe)
            session.flush()
            return probe.id

    def respond_probe(probe_id, response):
        with session_scope() as session:
            session.execute(
                update(ActivenessProbe).where(ActivenessProbe.id == probe_id).values(response=response, responded=now())
            )

    _, _, fast = request()
    _, _, slow = request()
    _, _, ignored = request()
    _, _, declined = request()
    # never approved, so the host never saw it: left out
    request(approve=False)
    # the sender deletes their account before the host answers: left out
    deleted_surfer, _, _ = request()
    # the host blocks the sender before answering: left out
    blocked_surfer, _, _ = request()
    banned_surfer, _, sender_banned = request()
    _, cancelled_early_token, cancelled_early = request()
    _, cancelled_late_token, cancelled_late = request()
    request(approve=False, recipient=spam_target)
    answered_probe = start_probe()

    frozen_timewarp.advance(timedelta(hours=1))
    # the host can't answer requests while a probe is pending
    respond_probe(answered_probe, ActivenessProbeStatus.still_active)
    reply(fast)
    reply(declined, messages_pb2.HOST_REQUEST_STATUS_DECLINED)
    # the host answers in time and the sender is banned later: still a hit
    reply(sender_banned)
    # cancelled within 96 hours: left out
    cancel(cancelled_early_token, cancelled_early)
    expired_probe = start_probe()

    frozen_timewarp.advance(timedelta(hours=96))
    respond_probe(expired_probe, ActivenessProbeStatus.expired)

    frozen_timewarp.advance(timedelta(days=1))
    # answered after 96 hours: a miss, but accepted within 168 hours
    reply(slow)
    # cancelled after 96 hours: a miss, but left out of the acceptance rate as it was cancelled within 168 hours
    cancel(cancelled_late_token, cancelled_late)
    # its 96 hours aren't over when the rates are computed: left out
    request()

    frozen_timewarp.advance(timedelta(days=2))
    make_user_block(host, blocked_surfer)
    with session_scope() as session:
        session.execute(update(User).where(User.id == deleted_surfer.id).values(deleted_at=now()))
        session.execute(update(User).where(User.id == banned_surfer.id).values(banned_at=now()))
    # still pending: left out
    start_probe()

    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")
        rates = {
            user_id: (requests, requests96h, probes96h, response96h, requests168h, accept168h)
            for user_id, requests, requests96h, probes96h, response96h, requests168h, accept168h in session.execute(
                select(
                    UserResponseRate.user_id,
                    UserResponseRate.requests,
                    UserResponseRate.requests96h,
                    UserResponseRate.probes96h,
                    UserResponseRate.response96h,
                    UserResponseRate.requests168h,
                    UserResponseRate.accept168h,
                ).where(UserResponseRate.user_id.in_([host.id, spam_target.id]))
            )
        }

    requests, requests96h, probes96h, response96h, requests168h, accept168h = rates[host.id]
    # the never approved request and the ones from the deleted and blocked senders are left out
    assert requests == 11
    # hits: fast, declined, sender_banned and the answered probe; misses: slow, ignored, cancelled_late and the expired probe
    assert requests96h == 6
    assert probes96h == 2
    assert response96h is not None
    assert float(response96h) == pytest.approx(4 / 8)
    # hits: fast, slow and sender_banned; misses: ignored and declined
    assert requests168h == 5
    assert accept168h is not None
    assert float(accept168h) == pytest.approx(3 / 5)
    assert spam_target.id not in rates


def test_response96h_decayed(db, frozen_timewarp):
    moderator = Moderator()
    host, host_token = generate_user()

    # a day apart, oldest first: answered in time, ignored, never approved (left out), answered in time
    for approve, answer in [(True, True), (True, False), (False, False), (True, True)]:
        _, surfer_token = generate_user()
        host_request_id = requests_api.create_host_request(
            token=surfer_token, host_user_id=host.id, approve_by=moderator if approve else None
        )
        frozen_timewarp.advance(timedelta(hours=1))
        if answer:
            requests_api.respond_host_request(
                token=host_token, host_request_id=host_request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
            )
        frozen_timewarp.advance(timedelta(hours=23))

    frozen_timewarp.advance(timedelta(days=7))
    with session_scope() as session:
        refresh_materialized_view(session, "user_response_rates")
        requests_decayed, responses_decayed = session.execute(
            select(UserResponseRate.requests96h_decayed, UserResponseRate.responses96h_decayed).where(
                UserResponseRate.user_id == host.id
            )
        ).one()

    assert requests_decayed is not None
    assert responses_decayed is not None
    assert float(requests_decayed) == pytest.approx(1 + 0.8 + 0.8**2)
    assert float(responses_decayed) == pytest.approx(1 + 0.8**2)


def test_notifications_host_request(
    db,
    frozen_timewarp: FrozenTimewarp,
    email_collector: EmailCollector,
    push_collector: PushCollector,
):
    frozen_timewarp.freeze_at("2000-01-01")
    moderator = Moderator()
    surfer, surfer_token = generate_user(complete_profile=True)
    host, host_token = generate_user(complete_profile=True)

    # Opt into the channels that are off by default, so that every channel gets tested
    notifications_api.set_notification_settings(
        token=host_token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=NotificationTopicAction.host_request__message.topic,
                action=NotificationTopicAction.host_request__message.action,
                delivery_method="email",
                enabled=True,
            ),
            notifications_pb2.SingleNotificationPreference(
                topic=NotificationTopicAction.host_request__missed_messages.topic,
                action=NotificationTopicAction.host_request__missed_messages.action,
                delivery_method="push",
                enabled=True,
            ),
        ],
    )

    hr_id = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host.id,
        from_date="2000-01-11",
        to_date="2000-01-12",
        approve_by=moderator,
    )
    request_link = f"/messages/request/{hr_id}"

    # create
    email = email_collector.pop_for_recipient(host.email, last=True)
    assert email.subject == f"[TEST] {surfer.name} sent you a host request"
    assert surfer.name in email.plain
    assert host.name in email.plain
    assert "11 January" in email.plain
    assert "12 January" in email.plain
    assert "quick decline" in email.plain.lower()
    assert request_link in email.plain

    push = push_collector.pop_for_user(host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__create.display
    assert push.content.title == f"New host request from {surfer.name}"

    # message
    requests_api.send_host_request_message(token=surfer_token, host_request_id=hr_id, text="Hello!")

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert email.subject == f"[TEST] {surfer.name} sent you a message in their host request"
    assert "Hello!" in email.plain
    assert request_link in email.plain

    push = push_collector.pop_for_user(host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__message.display
    assert push.content.title == surfer.name
    assert push.content.body == "Hello!"

    # Past the reminder interval, but within the missed messages lookback
    frozen_timewarp.freeze_at("2000-01-07")

    # reminder
    send_host_request_reminders(empty_pb2.Empty())

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert email.subject == f"[TEST] You have a pending host request from {surfer.name}"
    assert request_link in email.plain

    push = push_collector.pop_for_user(host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__reminder.display
    assert push.content.title == f"Pending request by {surfer.name}"

    # missed_messages
    send_request_notifications(empty_pb2.Empty())

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert email.subject == f"[TEST] {surfer.name} sent you message(s) in their host request"
    assert request_link in email.plain

    push = push_collector.pop_for_user(host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__missed_messages.display
    assert push.content.title == f"New messages from {surfer.name}"

    # decline
    requests_api.respond_host_request(
        token=host_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )

    email = email_collector.pop_for_recipient(surfer.email, last=True)
    assert email.subject == f"[TEST] {host.name} declined your host request"
    assert request_link in email.plain

    push = push_collector.pop_for_user(surfer.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__reject.display
    assert push.content.title == f"{host.name} declined your host request"

    # accept
    requests_api.respond_host_request(
        token=host_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    email = email_collector.pop_for_recipient(surfer.email, last=True)
    assert email.subject == f"[TEST] {host.name} accepted your host request"
    assert surfer.name in email.plain
    assert host.name in email.plain
    assert "11 January" in email.plain
    assert "12 January" in email.plain
    assert request_link in email.plain

    push = push_collector.pop_for_user(surfer.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__accept.display
    assert push.content.title == f"{host.name} accepted your host request"

    # confirm
    requests_api.respond_host_request(
        token=surfer_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    )

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert email.subject == f"[TEST] {surfer.name} confirmed their host request"
    assert request_link in email.plain

    push = push_collector.pop_for_user(host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__confirm.display
    assert push.content.title == f"{surfer.name} confirmed their host request"

    # cancel
    requests_api.respond_host_request(
        token=surfer_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert email.subject == f"[TEST] {surfer.name} cancelled their host request"
    assert request_link in email.plain

    push = push_collector.pop_for_user(host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__cancel.display
    assert push.content.title == f"{surfer.name} cancelled their host request"

    # Nobody was notified of their own actions
    assert email_collector.count() == 0
    assert push_collector.count_for_user(surfer.id) == 0
    assert push_collector.count_for_user(host.id) == 0


def test_notifications_public_trip_offer(
    db,
    frozen_timewarp: FrozenTimewarp,
    email_collector: EmailCollector,
    push_collector: PushCollector,
):
    frozen_timewarp.freeze_at("2000-01-01")
    moderator = Moderator()
    traveller, traveller_token = generate_user(complete_profile=True)
    host, host_token = generate_user(complete_profile=True)

    # Opt into the channels that are off by default, so that every channel gets tested
    notifications_api.set_notification_settings(
        token=traveller_token,
        preferences=[
            notifications_pb2.SingleNotificationPreference(
                topic=NotificationTopicAction.host_request__message.topic,
                action=NotificationTopicAction.host_request__message.action,
                delivery_method="email",
                enabled=True,
            ),
            notifications_pb2.SingleNotificationPreference(
                topic=NotificationTopicAction.host_request__missed_messages.topic,
                action=NotificationTopicAction.host_request__missed_messages.action,
                delivery_method="push",
                enabled=True,
            ),
        ],
    )

    from_date = date(2000, 1, 11)
    to_date = date(2000, 1, 12)
    trip_id = _create_public_trip(traveller.id, from_date, to_date)

    # The offering host is the initiator, and the traveller the recipient
    hr_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)
    request_link = f"/messages/request/{hr_id}"

    # create
    email = email_collector.pop_for_recipient(traveller.email, last=True)
    assert email.subject == f"[TEST] {host.name} sent you an invitation"
    assert request_link in email.plain

    push = push_collector.pop_for_user(traveller.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__create.display
    assert push.content.title == f"New invitation from {host.name}"

    # message
    requests_api.send_host_request_message(token=host_token, host_request_id=hr_id, text="Hello!")

    email = email_collector.pop_for_recipient(traveller.email, last=True)
    assert email.subject == f"[TEST] {host.name} sent you a message in their invitation"
    assert "Hello!" in email.plain
    assert request_link in email.plain

    push = push_collector.pop_for_user(traveller.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__message.display
    assert push.content.title == host.name
    assert push.content.body == "Hello!"

    # Past the reminder interval, but within the missed messages lookback
    frozen_timewarp.freeze_at("2000-01-07")

    # reminder
    send_host_request_reminders(empty_pb2.Empty())

    email = email_collector.pop_for_recipient(traveller.email, last=True)
    assert email.subject == f"[TEST] You have a pending invitation from {host.name}"
    assert request_link in email.plain

    push = push_collector.pop_for_user(traveller.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__reminder.display
    assert push.content.title == f"Pending invitation from {host.name}"

    # missed_messages
    send_request_notifications(empty_pb2.Empty())

    email = email_collector.pop_for_recipient(traveller.email, last=True)
    assert email.subject == f"[TEST] {host.name} sent you message(s) in their invitation"
    assert request_link in email.plain

    push = push_collector.pop_for_user(traveller.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__missed_messages.display
    assert push.content.title == f"New messages from {host.name}"

    # decline
    requests_api.respond_host_request(
        token=traveller_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert email.subject == f"[TEST] {traveller.name} declined your invitation"
    assert request_link in email.plain

    push = push_collector.pop_for_user(host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__reject.display
    assert push.content.title == f"{traveller.name} declined your invitation"

    # accept
    requests_api.respond_host_request(
        token=traveller_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert email.subject == f"[TEST] {traveller.name} accepted your invitation"
    assert request_link in email.plain

    push = push_collector.pop_for_user(host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__accept.display
    assert push.content.title == f"{traveller.name} accepted your invitation"

    # confirm
    requests_api.respond_host_request(
        token=host_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    )

    email = email_collector.pop_for_recipient(traveller.email, last=True)
    assert email.subject == f"[TEST] {host.name} confirmed their invitation"
    assert request_link in email.plain

    push = push_collector.pop_for_user(traveller.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__confirm.display
    assert push.content.title == f"{host.name} confirmed your stay"

    # cancel
    requests_api.respond_host_request(
        token=host_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )

    email = email_collector.pop_for_recipient(traveller.email, last=True)
    assert email.subject == f"[TEST] {host.name} cancelled their invitation"
    assert request_link in email.plain

    push = push_collector.pop_for_user(traveller.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__cancel.display
    assert push.content.title == f"{host.name} cancelled their invitation"

    # Nobody was notified of their own actions
    assert email_collector.count() == 0
    assert push_collector.count_for_user(traveller.id) == 0
    assert push_collector.count_for_user(host.id) == 0


def test_quick_decline(db, email_collector: EmailCollector):
    moderator = Moderator()
    host, host_token = generate_user(complete_profile=True)
    surfer, surfer_token = generate_user(complete_profile=True)

    hr_id = requests_api.create_host_request(token=surfer_token, host_user_id=host.id, approve_by=moderator)

    # The quick decline link is in the host request email
    email = email_collector.pop_for_recipient(host.email, last=True)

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
        if payload.HasField("host_request_quick_decline"):
            with auth_api_session() as (auth_api, metadata_interceptor):
                res = auth_api.Unsubscribe(
                    auth_pb2.UnsubscribeReq(
                        payload=b64decode(params["payload"][0]),
                        sig=b64decode(params["sig"][0]),
                    )
                )
                assert res.response == "Thank you for responding to the host request!"
            break
    else:
        raise Exception("Didn't find link")

    host_request = requests_api.get_host_request(token=surfer_token, host_request_id=hr_id)
    assert host_request.status == messages_pb2.HOST_REQUEST_STATUS_DECLINED


def test_host_req_feedback(db):
    moderator = Moderator()
    host, host_token = generate_user(complete_profile=True)
    host2, host2_token = generate_user(complete_profile=True)
    host3, host3_token = generate_user(complete_profile=True)
    surfer, surfer_token = generate_user(complete_profile=True)

    hr_id = requests_api.create_host_request(token=surfer_token, host_user_id=host.id, approve_by=moderator)
    hr2_id = requests_api.create_host_request(token=surfer_token, host_user_id=host2.id, approve_by=moderator)
    hr3_id = requests_api.create_host_request(token=surfer_token, host_user_id=host3.id, approve_by=moderator)

    res = requests_api.get_host_request(token=host_token, host_request_id=hr_id)
    assert not res.need_host_request_feedback

    requests_api.respond_host_request(
        token=host_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )

    res = requests_api.get_host_request(token=host_token, host_request_id=hr_id)
    assert res.need_host_request_feedback

    # surfer can't leave feedback
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that host request."):
        requests_api.send_host_request_feedback(token=surfer_token, host_request_id=hr_id)

    requests_api.send_host_request_feedback(
        token=host_token, host_request_id=hr_id, host_request_quality=requests_pb2.HOST_REQUEST_QUALITY_LOW
    )
    res = requests_api.get_host_request(token=host_token, host_request_id=hr_id)
    assert not res.need_host_request_feedback

    # can't leave it twice
    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, "You have already left feedback for this host request!"):
        requests_api.send_host_request_feedback(token=host_token, host_request_id=hr_id)

    res = requests_api.get_host_request(token=host_token, host_request_id=hr_id)
    assert not res.need_host_request_feedback

    requests_api.respond_host_request(
        token=host2_token, host_request_id=hr2_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )
    # can't leave feedback on the wrong one
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that host request."):
        requests_api.send_host_request_feedback(token=host2_token, host_request_id=hr_id)

    # null feedback is still feedback
    requests_api.send_host_request_feedback(token=host2_token, host_request_id=hr2_id)

    requests_api.respond_host_request(
        token=host3_token, host_request_id=hr3_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )

    requests_api.send_host_request_feedback(token=host3_token, host_request_id=hr3_id, decline_reason="bad req")


@pytest.mark.parametrize(
    "quality,expected",
    [
        (requests_pb2.HOST_REQUEST_QUALITY_UNSPECIFIED, None),
        (requests_pb2.HOST_REQUEST_QUALITY_LOW, HostRequestQuality.low_quality),
        (requests_pb2.HOST_REQUEST_QUALITY_OKAY, HostRequestQuality.okay_quality),
        (requests_pb2.HOST_REQUEST_QUALITY_HIGH, HostRequestQuality.high_quality),
    ],
)
def test_host_req_feedback_stores_quality(db, quality, expected):
    moderator = Moderator()
    host, host_token = generate_user(complete_profile=True)
    surfer, surfer_token = generate_user(complete_profile=True)

    hr_id = requests_api.create_host_request(token=surfer_token, host_user_id=host.id, approve_by=moderator)
    requests_api.respond_host_request(
        token=host_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )
    requests_api.send_host_request_feedback(token=host_token, host_request_id=hr_id, host_request_quality=quality)

    with session_scope() as session:
        stored = session.execute(
            select(HostRequestFeedback.request_quality).where(HostRequestFeedback.host_request_id == hr_id)
        ).scalar_one()
    assert stored == expected


def _make_trip_node_admin(user_id: int, trip_id: int):
    with session_scope() as session:
        node_id = session.execute(select(PublicTrip.node_id).where(PublicTrip.id == trip_id)).scalar_one()
        cluster_id = session.execute(
            select(Cluster.id).where(Cluster.parent_node_id == node_id).where(Cluster.is_official_cluster)
        ).scalar_one()
        session.add(ClusterSubscription(cluster_id=cluster_id, user_id=user_id, role=ClusterRole.admin))


def _create_public_trip(
    user_id: int,
    from_date,
    to_date,
    *,
    status=None,
    same_gender_only: bool = False,
    visibility: ModerationVisibility = ModerationVisibility.visible,
):
    with session_scope() as session:
        node = session.execute(select(Node).limit(1)).scalar_one_or_none()
        if node is None:
            node = Node(
                geom=to_multi(create_polygon_lat_lng([[0, 0], [0, 2], [2, 2], [2, 0], [0, 0]])),
                node_type=NodeType.locality,
            )
            session.add(node)
            session.flush()
            session.add(
                Cluster(
                    name="Test community",
                    description="Test",
                    parent_node_id=node.id,
                    is_official_cluster=True,
                )
            )
        moderation_state = ModerationState(
            object_type=ModerationObjectType.public_trip,
            object_id=0,  # placeholder, set after PublicTrip flush
            visibility=visibility,
        )
        session.add(moderation_state)
        session.flush()
        trip = PublicTrip(
            user_id=user_id,
            node_id=node.id,
            from_date=from_date,
            to_date=to_date,
            description="Looking for a host!",
            status=status or PublicTripStatus.searching_for_host,
            same_gender_only=same_gender_only,
            moderation_state_id=moderation_state.id,
        )
        session.add(trip)
        session.flush()
        moderation_state.object_id = trip.id
        return trip.id


def test_offer_to_host(db):
    """Hosts can offer to host a public trip; offered dates must be within trip dates."""
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    # Happy path: dates within trip window
    host_request_id = public_trips_api.offer_to_host(
        token=host_token,
        trip_id=trip_id,
        from_date=trip_from + timedelta(days=1),
        to_date=trip_to - timedelta(days=1),
        approve_by=moderator,
    )

    hr = requests_api.get_host_request(token=host_token, host_request_id=host_request_id)
    assert hr.public_trip_id == trip_id


def test_offer_to_host_min_length(db):
    """Offers on public trips have a shorter minimum length than regular host requests."""
    surfer, _ = generate_user()
    host, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    def offer(text: str) -> None:
        public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, text=text)

    with expect_rpc_error(
        grpc.StatusCode.INVALID_ARGUMENT,
        "Your offer to host cannot be shorter than 100 characters.",
    ):
        offer("a" * (PUBLIC_TRIP_OFFER_MIN_LENGTH_UTF16 - 1))

    # Shorter than a regular host request, but long enough for an offer
    offer("a" * PUBLIC_TRIP_OFFER_MIN_LENGTH_UTF16)


def test_offer_to_host_hosting_snapshot(db):
    """An offer snapshots the offering host's place, not the traveller's."""
    moderator = Moderator()
    surfer, _ = generate_user(city="Surfer city", geom=create_coordinate(1, 1), geom_radius=11)
    host, host_token = generate_user(city="Host city", geom=create_coordinate(2, 2), geom_radius=22)

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    host_request_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)

    hr = requests_api.get_host_request(token=host_token, host_request_id=host_request_id)
    assert hr.hosting_city == "Host city"
    assert round(hr.hosting_lat, 4) == 2
    assert round(hr.hosting_lng, 4) == 2
    assert hr.hosting_radius == 22


def test_public_trip_offer_stay_roles(db):
    """An offer reverses initiator/recipient, but the surfer and host are still the traveller and the host."""
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    host_request_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)

    with session_scope() as session:
        host_request = session.execute(
            select(HostRequest).where(HostRequest.conversation_id == host_request_id)
        ).scalar_one()
        assert host_request.initiator_user_id == host.id
        assert host_request.recipient_user_id == surfer.id
        assert host_request.surfer_user_id == surfer.id
        assert host_request.host_user_id == host.id

    for token in (surfer_token, host_token):
        hr = requests_api.get_host_request(token=token, host_request_id=host_request_id)
        assert hr.surfer_user_id == surfer.id
        assert hr.host_user_id == host.id

        listed = requests_api.list_host_requests(token=token).host_requests
        assert [(r.surfer_user_id, r.host_user_id) for r in listed] == [(surfer.id, host.id)]


def test_offer_to_host_dates_out_of_range(db):
    """Offered dates outside the trip window are rejected."""
    surfer, _ = generate_user()
    host, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    # from_date before trip starts
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        public_trips_api.offer_to_host(
            token=host_token,
            trip_id=trip_id,
            from_date=trip_from - timedelta(days=1),
            to_date=trip_from + timedelta(days=1),
        )

    # to_date after trip ends
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        public_trips_api.offer_to_host(
            token=host_token,
            trip_id=trip_id,
            from_date=trip_to - timedelta(days=1),
            to_date=trip_to + timedelta(days=1),
        )


def test_offer_to_host_own_trip(db):
    """A traveler can't offer to host their own trip."""
    traveler, traveler_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(traveler.id, trip_from, trip_to)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "You can't offer to host your own trip."):
        public_trips_api.offer_to_host(token=traveler_token, trip_id=trip_id)


def test_change_host_request_dates_public_trip_offer(db, frozen_timewarp: FrozenTimewarp):
    frozen_timewarp.freeze_at(datetime(2000, 1, 1, tzinfo=UTC))
    moderator = Moderator()
    traveler, _ = generate_user()
    _, host_token = generate_user()

    trip_id = _create_public_trip(traveler.id, date(2000, 1, 2), date(2000, 1, 5))
    host_request_id = public_trips_api.offer_to_host(
        token=host_token,
        trip_id=trip_id,
        from_date=date(2000, 1, 2),
        to_date=date(2000, 1, 4),
        approve_by=moderator,
    )

    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION, "You can't change the dates of an offer on a public trip."
    ):
        requests_api.change_host_request_dates(
            token=host_token, host_request_id=host_request_id, from_date="2000-01-03", to_date="2000-01-05"
        )


def test_offer_to_host_disabled(db, feature_flags: FeatureFlags):
    feature_flags.set("public_trips_enabled", False)

    traveler, _ = generate_user()
    _, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(traveler.id, trip_from, trip_to)

    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE):
        public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, from_date=trip_from, to_date=trip_to)


def test_offer_to_host_incomplete_profile(db):
    traveler, _ = generate_user()
    _, host_token = generate_user(complete_profile=False)

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(traveler.id, trip_from, trip_to)

    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION, "You have to complete your profile before you can offer to host."
    ):
        public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)


def test_offer_to_host_closed_public_trip(db):
    """Cannot offer to host a trip that's been closed."""
    surfer, _ = generate_user()
    host, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to, status=PublicTripStatus.closed)

    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)


def test_offer_to_host_nonexistent_public_trip(db):
    """Nonexistent public trip ID returns NOT_FOUND."""
    surfer, _ = generate_user()
    host, host_token = generate_user()

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
        # Explicit dates, since there's no trip to take them from.
        public_trips_api.offer_to_host(
            token=host_token,
            trip_id=999999,
            from_date=today() + timedelta(days=10),
            to_date=today() + timedelta(days=20),
        )


def test_offer_to_host_shadowed_public_trip(db):
    """A trip awaiting moderation can't be offered on until it's approved."""
    moderator = Moderator()
    surfer, _ = generate_user()
    host, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to, visibility=ModerationVisibility.shadowed)

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that public trip."):
        public_trips_api.offer_to_host(
            token=host_token,
            trip_id=trip_id,
            from_date=trip_from + timedelta(days=1),
            to_date=trip_to - timedelta(days=1),
        )

    moderator.approve_public_trip(trip_id)

    assert public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)


def test_offer_to_host_hidden_public_trip(db):
    """A hidden trip can't be offered on."""
    surfer, _ = generate_user()
    host, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to, visibility=ModerationVisibility.hidden)

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that public trip."):
        public_trips_api.offer_to_host(
            token=host_token,
            trip_id=trip_id,
            from_date=trip_from + timedelta(days=1),
            to_date=trip_to - timedelta(days=1),
        )


def test_create_request_has_no_public_trip_id(db):
    """A plain host request isn't linked to a public trip."""
    moderator = Moderator()
    surfer, _ = generate_user()
    host, host_token = generate_user()

    host_request_id = requests_api.create_host_request(token=host_token, host_user_id=surfer.id, approve_by=moderator)

    hr = requests_api.get_host_request(token=host_token, host_request_id=host_request_id)
    assert not hr.HasField("public_trip_id")


def test_offer_to_host_same_gender_only_wrong_gender_rejected(db):
    surfer, _ = generate_user(gender="Woman")
    _, host_token = generate_user(gender="Man")

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to, same_gender_only=True)

    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, from_date=trip_from, to_date=trip_to)


def test_offer_to_host_same_gender_only_same_gender_allowed(db):
    moderator = Moderator()
    surfer, _ = generate_user(gender="Woman")
    _, host_token = generate_user(gender="Woman")

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to, same_gender_only=True)

    host_request_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)
    assert host_request_id > 0


def test_offer_to_host_same_gender_only_moderator_of_other_gender_rejected(db):
    moderator = Moderator()
    surfer, _ = generate_user(gender="Woman")
    host, host_token = generate_user(gender="Man")

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to, same_gender_only=True)
    _make_trip_node_admin(host.id, trip_id)

    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION, "This trip is only open to offers from people of the same gender."
    ):
        public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)


def test_list_host_requests_public_trip_offer_by_stay_role(db):
    """only_sent/only_received follow the stay roles, so an offer the host started is hosting for them."""
    moderator = Moderator()
    traveller, traveller_token = generate_user()
    host, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(traveller.id, trip_from, trip_to)

    offer_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)

    def listed_ids(token: str, *, only_sent: bool = False, only_received: bool = False) -> list[int]:
        res = requests_api.list_host_requests(token=token, only_sent=only_sent, only_received=only_received)
        return [hr.host_request_id for hr in res.host_requests]

    # the host offered, but they're the one hosting
    assert listed_ids(host_token, only_received=True) == [offer_id]
    assert listed_ids(host_token, only_sent=True) == []
    # the traveller received the offer, but they're the one surfing
    assert listed_ids(traveller_token, only_sent=True) == [offer_id]
    assert listed_ids(traveller_token, only_received=True) == []

    res = requests_api.list_host_requests(token=traveller_token)
    assert res.host_requests[0].public_trip_id == trip_id


def test_offer_to_host_duplicate_offer_rejected(db):
    surfer, _ = generate_user()
    _, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)
    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)


def test_offer_to_host_allowed_after_withdrawal(db):
    """Withdrawing an offer frees the host to offer again, e.g. to renegotiate dates."""
    moderator = Moderator()
    surfer, _ = generate_user()
    _, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    request_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)

    requests_api.respond_host_request(
        token=host_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )

    # a second offer on shorter dates now goes through
    second_request_id = public_trips_api.offer_to_host(
        token=host_token,
        trip_id=trip_id,
        from_date=trip_from,
        to_date=trip_to - timedelta(days=2),
    )
    assert second_request_id != request_id

    # ...but that new offer is active, so a third is still blocked
    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)


def test_no_feedback_for_declined_public_trip_offer(db):
    """Decline feedback is a host's view of a surfer's request, so a traveller declining an offer isn't asked."""
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    _, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    request_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)

    requests_api.respond_host_request(
        token=surfer_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )
    res = requests_api.get_host_request(token=surfer_token, host_request_id=request_id)
    assert not res.need_host_request_feedback

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
        requests_api.send_host_request_feedback(
            token=surfer_token, host_request_id=request_id, host_request_quality=requests_pb2.HOST_REQUEST_QUALITY_LOW
        )

    res = requests_api.get_host_request(token=host_token, host_request_id=request_id)
    assert not res.need_host_request_feedback


def test_db_allows_one_active_offer_per_trip(db):
    """The database backs up the duplicate-offer check, e.g. against two concurrent offers."""
    moderator = Moderator()
    surfer, _ = generate_user()
    _, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    withdrawn_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)

    requests_api.respond_host_request(
        token=host_token, host_request_id=withdrawn_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )
    public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)

    # reviving the withdrawn offer would leave the host with two active offers on the trip
    with pytest.raises(IntegrityError):
        with session_scope() as session:
            session.execute(
                update(HostRequest)
                .where(HostRequest.conversation_id == withdrawn_id)
                .values(status=HostRequestStatus.pending)
            )


def test_public_trip_offer_responses_arent_host_response_metrics(db):
    """The traveller answering an offer on their trip isn't a host responding, so it's left out of host metrics."""
    moderator = Moderator()
    traveller, traveller_token = generate_user()
    _, host_token = generate_user()
    other_host, other_host_token = generate_user()
    trip_id = _create_public_trip(traveller.id, today() + timedelta(days=5), today() + timedelta(days=10))
    offer_id = _offer_to_host_via_api(host_token, trip_id, moderator)
    request_id = _create_host_request_via_api(traveller_token, other_host.id, moderator)

    with patch.multiple(
        "couchers.servicers.requests",
        host_request_first_response_histogram=DEFAULT,
        host_request_responses_counter=DEFAULT,
    ) as metrics:
        requests_api.send_host_request_message(
            token=traveller_token, host_request_id=offer_id, text="Thanks for the offer!"
        )
        requests_api.respond_host_request(
            token=traveller_token, host_request_id=offer_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
        )
        metrics["host_request_first_response_histogram"].labels.assert_not_called()
        metrics["host_request_responses_counter"].labels.assert_not_called()

        # a host answering a regular request is still counted
        requests_api.respond_host_request(
            token=other_host_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
        )
        metrics["host_request_first_response_histogram"].labels.assert_called_once()
        metrics["host_request_responses_counter"].labels.assert_called_once()


def test_public_trip_offers_are_counted_separately_from_host_requests(db):
    moderator = Moderator()
    traveller, traveller_token = generate_user(gender="Woman")
    _, host_token = generate_user(gender="Man")
    other_host, _ = generate_user(gender="Non-binary")
    trip_id = _create_public_trip(traveller.id, today() + timedelta(days=5), today() + timedelta(days=10))

    with patch.multiple(
        "couchers.servicers.requests",
        host_requests_sent_counter=DEFAULT,
        account_age_on_host_request_create_histogram=DEFAULT,
        public_trip_offers_sent_counter=DEFAULT,
    ) as metrics:
        _offer_to_host_via_api(host_token, trip_id, moderator)
        metrics["host_requests_sent_counter"].labels.assert_not_called()
        metrics["account_age_on_host_request_create_histogram"].labels.assert_not_called()
        metrics["public_trip_offers_sent_counter"].labels.assert_called_once_with("Man", "Woman")

        _create_host_request_via_api(traveller_token, other_host.id, moderator)
        metrics["host_requests_sent_counter"].labels.assert_called_once_with("Woman", "Non-binary")
        metrics["account_age_on_host_request_create_histogram"].labels.assert_called_once_with("Woman", "Non-binary")
        metrics["public_trip_offers_sent_counter"].labels.assert_called_once()


def test_excessive_public_trip_offers_report_the_traveller_as_recipient(
    db, low_rate_limits, email_collector: EmailCollector
):
    host, host_token = generate_user()
    rate_limit_definition = RATE_LIMIT_DEFINITIONS[RateLimitAction.host_request]
    trip_from = today() + timedelta(days=5)
    trip_to = today() + timedelta(days=10)

    travellers = []
    for _ in range(rate_limit_definition.warning_limit + 1):
        traveller, _ = generate_user()
        travellers.append(traveller)
        public_trips_api.offer_to_host(token=host_token, trip_id=_create_public_trip(traveller.id, trip_from, trip_to))

    email = email_collector.pop_for_reports(last=True)
    assert email.plain.startswith(f"User {host.username} has sent {rate_limit_definition.warning_limit} host requests")
    assert "recipient username" in email.plain
    assert "public trip ID" in email.plain
    assert "host username" not in email.plain
    assert travellers[0].username in email.plain


def test_offer_to_host_blocked_after_traveller_declines(db):
    """Only the host withdrawing frees them to re-offer; being declined does not."""
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    _, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(surfer.id, trip_from, trip_to)

    request_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)

    # the traveller is the recipient on an offer, so they are the one who declines
    requests_api.respond_host_request(
        token=surfer_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )

    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        public_trips_api.offer_to_host(token=host_token, trip_id=trip_id)


def _create_accepted_request(surfer_token: str, host_token: str, host_id: int, moderator, days_ahead: int = 2) -> int:
    request_id = requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host_id,
        from_date=today() + timedelta(days=days_ahead),
        to_date=today() + timedelta(days=days_ahead + 1),
        approve_by=moderator,
    )
    requests_api.respond_host_request(
        token=host_token, host_request_id=request_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )
    return request_id


def _upcoming_stay_ids(token: str, role: requests_pb2.StayRole.ValueType) -> list[int]:
    res = requests_api.list_stays(token=token, role=role)
    return [hr.host_request_id for hr in res.host_requests]


def test_ListStays_by_role(db):
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, host_token = generate_user()

    request_id = _create_accepted_request(surfer_token, host_token, host.id, moderator)

    assert _upcoming_stay_ids(host_token, requests_pb2.STAY_ROLE_HOSTING) == [request_id]
    assert _upcoming_stay_ids(host_token, requests_pb2.STAY_ROLE_SURFING) == []
    assert _upcoming_stay_ids(surfer_token, requests_pb2.STAY_ROLE_SURFING) == [request_id]
    assert _upcoming_stay_ids(surfer_token, requests_pb2.STAY_ROLE_HOSTING) == []

    res = requests_api.list_stays(token=host_token, role=requests_pb2.STAY_ROLE_HOSTING)
    stay = res.host_requests[0]
    assert stay.surfer_user_id == surfer.id
    assert stay.host_user_id == host.id
    assert stay.status == messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    assert stay.from_date == (today() + timedelta(days=2)).isoformat()
    # built with host_request_to_pb, so it's as complete as GetHostRequest's
    assert stay == requests_api.get_host_request(token=host_token, host_request_id=stay.host_request_id)
    assert stay.timezone
    assert stay.latest_message.message_id


def test_ListStays_public_trip_offer_by_stay_role(db):
    """An offer is started by the host, but they're still the one hosting."""
    moderator = Moderator()
    traveller, traveller_token = generate_user()
    _host, host_token = generate_user()

    trip_from = today() + timedelta(days=10)
    trip_to = today() + timedelta(days=20)
    trip_id = _create_public_trip(traveller.id, trip_from, trip_to)

    offer_id = public_trips_api.offer_to_host(token=host_token, trip_id=trip_id, approve_by=moderator)

    # the traveller is the recipient of an offer, so they accept it
    requests_api.respond_host_request(
        token=traveller_token, host_request_id=offer_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    assert _upcoming_stay_ids(host_token, requests_pb2.STAY_ROLE_HOSTING) == [offer_id]
    assert _upcoming_stay_ids(host_token, requests_pb2.STAY_ROLE_SURFING) == []
    assert _upcoming_stay_ids(traveller_token, requests_pb2.STAY_ROLE_SURFING) == [offer_id]
    assert _upcoming_stay_ids(traveller_token, requests_pb2.STAY_ROLE_HOSTING) == []

    res = requests_api.list_stays(token=traveller_token, role=requests_pb2.STAY_ROLE_SURFING)
    assert res.host_requests[0].public_trip_id == trip_id


def test_ListStays_only_accepted_or_confirmed_and_not_ended(db):
    moderator = Moderator()
    _surfer, surfer_token = generate_user()
    host, host_token = generate_user()

    accepted_id = _create_accepted_request(surfer_token, host_token, host.id, moderator, days_ahead=2)
    confirmed_id = _create_accepted_request(surfer_token, host_token, host.id, moderator, days_ahead=4)
    declined_id = _create_accepted_request(surfer_token, host_token, host.id, moderator, days_ahead=6)
    ended_id = _create_accepted_request(surfer_token, host_token, host.id, moderator, days_ahead=8)

    requests_api.respond_host_request(
        token=surfer_token, host_request_id=confirmed_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    )
    requests_api.respond_host_request(
        token=host_token, host_request_id=declined_id, status=messages_pb2.HOST_REQUEST_STATUS_DECLINED
    )

    # a pending request isn't upcoming yet
    requests_api.create_host_request(
        token=surfer_token,
        host_user_id=host.id,
        from_date=today() + timedelta(days=10),
        to_date=today() + timedelta(days=11),
        approve_by=moderator,
    )

    with session_scope() as session:
        hr = session.execute(select(HostRequest).where(HostRequest.conversation_id == ended_id)).scalar_one()
        hr.from_date = today() - timedelta(days=3)
        hr.to_date = today() - timedelta(days=2)

    assert _upcoming_stay_ids(host_token, requests_pb2.STAY_ROLE_HOSTING) == [accepted_id, confirmed_id]
    assert _upcoming_stay_ids(surfer_token, requests_pb2.STAY_ROLE_SURFING) == [accepted_id, confirmed_id]


def test_ListStays_sorted_and_paginated(db):
    moderator = Moderator()
    _surfer, surfer_token = generate_user()
    host, host_token = generate_user()

    # created out of order, listed soonest first
    later_id = _create_accepted_request(surfer_token, host_token, host.id, moderator, days_ahead=9)
    soonest_id = _create_accepted_request(surfer_token, host_token, host.id, moderator, days_ahead=2)
    middle_id = _create_accepted_request(surfer_token, host_token, host.id, moderator, days_ahead=5)

    page1 = requests_api.list_stays(token=host_token, role=requests_pb2.STAY_ROLE_HOSTING, page_size=2)
    assert [hr.host_request_id for hr in page1.host_requests] == [soonest_id, middle_id]
    assert page1.next_page_token

    page2 = requests_api.list_stays(
        token=host_token, role=requests_pb2.STAY_ROLE_HOSTING, page_size=2, page_token=page1.next_page_token
    )
    assert [hr.host_request_id for hr in page2.host_requests] == [later_id]
    assert not page2.next_page_token


def test_ListStays_hides_blocked_users(db):
    moderator = Moderator()
    surfer, surfer_token = generate_user()
    host, host_token = generate_user()

    _create_accepted_request(surfer_token, host_token, host.id, moderator)
    make_user_block(host, surfer)

    assert _upcoming_stay_ids(host_token, requests_pb2.STAY_ROLE_HOSTING) == []
    assert _upcoming_stay_ids(surfer_token, requests_pb2.STAY_ROLE_SURFING) == []


def test_ListStays_requires_role(db):
    _, token = generate_user()

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        requests_api.list_stays(token=token, role=requests_pb2.STAY_ROLE_UNSPECIFIED)


def test_host_request_reminder_push_for_newbie_host(
    db,
    frozen_timewarp: FrozenTimewarp,
    push_collector: PushCollector,
):
    frozen_timewarp.freeze_at("2000-01-01")
    moderator = Moderator()
    surfer, surfer_token = generate_user(complete_profile=True)
    home = "My home is a cosy flat with a spare room and a very comfy couch."
    newbie_host, _ = generate_user(complete_profile=True, hosting_status=HostingStatus.can_host, about_place=home)
    # an incomplete "my home" keeps this host out of the newbie pool
    other_host, _ = generate_user(complete_profile=True, hosting_status=HostingStatus.can_host, about_place=None)

    for host in (newbie_host, other_host):
        requests_api.create_host_request(
            token=surfer_token,
            host_user_id=host.id,
            from_date=date(2000, 1, 11),
            to_date=date(2000, 1, 12),
            approve_by=moderator,
        )

    frozen_timewarp.freeze_at("2000-01-04")
    send_host_request_reminders(empty_pb2.Empty())

    push = push_collector.pop_for_user(newbie_host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__reminder.display
    assert push.content.body == (
        f"{surfer.name} is waiting for your response. "
        "As a new host, responding in the next 2 days helps you get shown to more surfers."
    )

    push = push_collector.pop_for_user(other_host.id, last=True)
    assert push.topic_action == NotificationTopicAction.host_request__reminder.display
    assert push.content.body == (
        f"{surfer.name} is waiting for your response. Please respond in the next 2 days, even if you can't host."
    )
