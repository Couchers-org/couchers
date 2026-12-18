from datetime import UTC, date, datetime, timedelta

import grpc
import pytest
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from couchers.db import session_scope
from couchers.models import (
    Cluster,
    ClusterRole,
    ClusterSubscription,
    ModerationObjectType,
    ModerationQueueItem,
    ModerationState,
    ModerationTrigger,
    ModerationVisibility,
    Node,
    NodeType,
    User,
)
from couchers.models.host_requests import HostRequest, HostRequestStatus
from couchers.models.public_trips import PublicTrip, PublicTripStatus
from couchers.proto import moderation_pb2, public_trips_pb2
from couchers.utils import create_polygon_lat_lng, now, to_multi, today
from tests.fixtures.api import public_trips as public_trips_api
from tests.fixtures.db import generate_moderator, generate_user
from tests.fixtures.misc import Moderator
from tests.fixtures.rpc_errors import expect_rpc_error

# 150+ utf-16 code units to satisfy PUBLIC_TRIP_DESCRIPTION_MIN_LENGTH_UTF16.
VALID_DESCRIPTION = (
    "Visiting the area for a week for a music festival. I love meeting new people "
    "and would really appreciate local tips. Happy to help with tasks in exchange."
)


def _make_node(node_type: NodeType = NodeType.locality, small_community_features_enabled: bool = True) -> int:
    # Polygon inside the fake Europe/Helsinki timezone area so node.timezone resolves.
    with session_scope() as session:
        node = Node(
            geom=to_multi(create_polygon_lat_lng([[60, 24], [60, 26], [62, 26], [62, 24], [60, 24]])),
            node_type=node_type,
        )
        session.add(node)
        session.flush()
        cluster = Cluster(
            name="Test community",
            description="Test",
            parent_node_id=node.id,
            is_official_cluster=True,
            small_community_features_enabled=small_community_features_enabled,
        )
        session.add(cluster)
        session.flush()
        return node.id


def _make_node_admin(user_id: int, node_id: int):
    with session_scope() as session:
        cluster_id = session.execute(
            select(Cluster.id).where(Cluster.parent_node_id == node_id).where(Cluster.is_official_cluster)
        ).scalar_one()
        session.add(ClusterSubscription(cluster_id=cluster_id, user_id=user_id, role=ClusterRole.admin))


def test_create_public_trip(db):
    user, token = generate_user()
    node_id = _make_node()

    from_date = today() + timedelta(days=5)
    to_date = today() + timedelta(days=10)

    res = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=from_date, to_date=to_date, description=VALID_DESCRIPTION
    )

    assert res.trip_id > 0
    assert res.user.user_id == user.id
    assert res.community_id == node_id
    assert res.community_slug == "test-community"
    assert res.community_name == "Test community"
    assert res.from_date == from_date.isoformat()
    assert res.to_date == to_date.isoformat()
    assert res.description == VALID_DESCRIPTION
    assert res.status == public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST

    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == res.trip_id)).scalar_one()
        assert trip.user_id == user.id
        assert trip.node_id == node_id
        assert trip.status == PublicTripStatus.searching_for_host


def test_create_public_trip_incomplete_profile(db):
    _, token = generate_user(complete_profile=False)
    node_id = _make_node()

    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION,
        "You have to complete your profile before you can create a public trip.",
    ):
        public_trips_api.create_public_trip(token=token, community_id=node_id)


def test_create_public_trip_community_not_found(db):
    _, token = generate_user()

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Community not found."):
        public_trips_api.create_public_trip(token=token, community_id=999999)


def test_create_public_trip_not_enabled(db):
    _, token = generate_user()
    node_id = _make_node(small_community_features_enabled=False)

    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, "Public trips are not enabled in this community."):
        public_trips_api.create_public_trip(token=token, community_id=node_id)


@pytest.mark.parametrize(
    "node_type",
    [NodeType.region, NodeType.subregion, NodeType.locality, NodeType.sublocality],
)
def test_create_public_trip_allows_region_and_narrower(db, node_type):
    _, token = generate_user()
    node_id = _make_node(node_type=node_type)

    res = public_trips_api.create_public_trip(token=token, community_id=node_id)
    assert res.trip_id > 0


def test_create_public_trip_in_past_uses_node_timezone(db, frozen_timewarp):
    # Default user geom resolves to America/New_York; the node's geom is in Europe/Helsinki.
    # At 23:00 UTC, Helsinki (UTC+2) has already rolled into the next day (2000-01-01)
    # while NYC (UTC-5) is still on 1999-12-31. A from_date of 1999-12-31 is "today" in NYC but
    # "yesterday" in Helsinki, and must be rejected because the check uses the node's tz.
    frozen_timewarp.freeze_at(datetime(1999, 12, 31, 23, 0, tzinfo=UTC))
    _, token = generate_user()
    node_id = _make_node()

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "The arrival date is in the past for this community."):
        public_trips_api.create_public_trip(
            token=token, community_id=node_id, from_date=date(1999, 12, 31), to_date=date(2000, 1, 5)
        )


@pytest.mark.parametrize(
    "from_days,to_days,message",
    [
        (-2, 1, "The arrival date is in the past for this community."),
        (10, 5, "The departure date must be after the arrival date."),
        (366, 370, "The arrival date must be within one year from today."),
        (5, 375, "A public trip can't be longer than one year."),
    ],
)
def test_create_update_date_validation(db, frozen_timewarp, from_days, to_days, message):
    user, token = generate_user()
    node_id = _make_node()

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, message):
        public_trips_api.create_public_trip(
            token=token,
            community_id=node_id,
            from_date=today() + timedelta(days=from_days),
            to_date=today() + timedelta(days=to_days),
        )

    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=20), to_date=today() + timedelta(days=25)
    ).trip_id
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, message):
        public_trips_api.update_public_trip(
            token=token,
            trip_id=trip_id,
            from_date=today() + timedelta(days=from_days),
            to_date=today() + timedelta(days=to_days),
        )


def test_create_public_trip_date_errors(db):
    _, token = generate_user()
    node_id = _make_node()

    # from_date in the past
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        public_trips_api.create_public_trip(
            token=token,
            community_id=node_id,
            from_date=today() - timedelta(days=2),
            to_date=today() + timedelta(days=1),
        )

    # from_date after to_date
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        public_trips_api.create_public_trip(
            token=token,
            community_id=node_id,
            from_date=today() + timedelta(days=10),
            to_date=today() + timedelta(days=5),
        )

    # empty description
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        public_trips_api.create_public_trip(token=token, community_id=node_id, description="   ")

    # invalid date format
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        public_trips_api.create_public_trip(
            token=token, community_id=node_id, from_date="not-a-date", to_date=today() + timedelta(days=10)
        )


@pytest.mark.parametrize("nights", [0, 1])
def test_create_public_trip_minimum_stay(db, nights):
    _, token = generate_user()
    node_id = _make_node()
    from_date = today() + timedelta(days=5)
    to_date = from_date + timedelta(days=nights)

    if nights == 0:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "The departure date must be after the arrival date."):
            public_trips_api.create_public_trip(token=token, community_id=node_id, from_date=from_date, to_date=to_date)
    else:
        res = public_trips_api.create_public_trip(
            token=token, community_id=node_id, from_date=from_date, to_date=to_date
        )
        assert res.trip_id > 0


def test_create_public_trip_multiple_overlaps(db):
    user, token = generate_user()
    node_id = _make_node()
    for start, end in [(5, 10), (15, 20)]:
        public_trips_api.create_public_trip(
            token=token,
            community_id=node_id,
            from_date=today() + timedelta(days=start),
            to_date=today() + timedelta(days=end),
        )

    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION,
        "You already have an active public trip in this community with overlapping dates.",
    ):
        public_trips_api.create_public_trip(
            token=token,
            community_id=node_id,
            from_date=today() + timedelta(days=8),
            to_date=today() + timedelta(days=17),
        )


@pytest.mark.parametrize("start,end", [(4, 6), (9, 11), (6, 9), (4, 11), (5, 10)])
def test_create_public_trip_overlap_boundaries(db, start, end):
    user, token = generate_user()
    node_id = _make_node()
    public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    )

    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        public_trips_api.create_public_trip(
            token=token,
            community_id=node_id,
            from_date=today() + timedelta(days=start),
            to_date=today() + timedelta(days=end),
        )


@pytest.mark.parametrize("start,end", [(4, 5), (10, 11)])
def test_create_public_trip_back_to_back(db, start, end):
    user, token = generate_user()
    node_id = _make_node()
    public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    )

    res = public_trips_api.create_public_trip(
        token=token,
        community_id=node_id,
        from_date=today() + timedelta(days=start),
        to_date=today() + timedelta(days=end),
    )
    assert res.trip_id > 0


@pytest.mark.parametrize("nights", [-1, 0])
def test_public_trip_date_constraint(db, nights):
    _, token = generate_user()
    node_id = _make_node()
    from_date = today() + timedelta(days=5)
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=from_date, to_date=from_date + timedelta(days=1)
    ).trip_id

    with pytest.raises(IntegrityError, match="ck_public_trips_valid_date_range"):
        with session_scope() as session:
            session.execute(
                update(PublicTrip).where(PublicTrip.id == trip_id).values(to_date=from_date + timedelta(days=nights))
            )


def test_create_public_trip_overlap(db):
    _, token = generate_user()
    node_id = _make_node()

    public_trips_api.create_public_trip(
        token=token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
    )

    # overlapping dates should fail
    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        public_trips_api.create_public_trip(
            token=token,
            community_id=node_id,
            from_date=today() + timedelta(days=8),
            to_date=today() + timedelta(days=12),
        )

    # non-overlapping dates should succeed
    res = public_trips_api.create_public_trip(
        token=token,
        community_id=node_id,
        from_date=today() + timedelta(days=20),
        to_date=today() + timedelta(days=25),
    )
    assert res.trip_id > 0


def test_create_public_trip_closed_trip_allows_new_overlap(db):
    _, token = generate_user()
    node_id = _make_node()

    closed_trip_id = public_trips_api.create_public_trip(
        token=token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
    ).trip_id
    public_trips_api.update_public_trip(
        token=token, trip_id=closed_trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
    )

    # closed trips shouldn't block new overlapping ones
    res = public_trips_api.create_public_trip(
        token=token,
        community_id=node_id,
        from_date=today() + timedelta(days=7),
        to_date=today() + timedelta(days=12),
    )
    assert res.trip_id > 0


def test_get_public_trip(db):
    user, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id

    res = public_trips_api.get_public_trip(token=token, trip_id=trip_id)
    assert res.trip_id == trip_id
    assert res.user.user_id == user.id
    assert res.community_slug == "test-community"
    assert res.community_name == "Test community"
    assert res.timezone == "Europe/Helsinki"


def test_get_public_trip_not_found(db):
    _, token = generate_user()
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
        public_trips_api.get_public_trip(token=token, trip_id=999999)


def test_list_public_trips(db, moderator):
    _, traveler_token = generate_user()
    _, host_token = generate_user()
    node_id = _make_node()

    trip1 = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    ).trip_id
    trip2 = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=20),
        to_date=today() + timedelta(days=25),
        approve_by=moderator,
    ).trip_id

    res = public_trips_api.list_public_trips(token=host_token, community_id=node_id)
    returned_ids = {t.trip_id for t in res.public_trips}
    assert returned_ids == {trip1, trip2}
    assert all(t.community_slug == "test-community" for t in res.public_trips)
    assert all(t.community_name == "Test community" for t in res.public_trips)


def test_list_public_trips_filters_closed_and_past(db, frozen_timewarp, moderator):
    _, traveler_token = generate_user()
    _, host_token = generate_user()
    node_id = _make_node()

    # past trip (to_date < today) - should be hidden
    public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today(),
        to_date=today() + timedelta(days=5),
        approve_by=moderator,
    )
    frozen_timewarp.advance(timedelta(days=6))

    active = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    ).trip_id
    # closed trip - should be hidden
    closed = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=15),
        to_date=today() + timedelta(days=20),
        approve_by=moderator,
    ).trip_id
    public_trips_api.update_public_trip(
        token=traveler_token, trip_id=closed, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
    )

    res = public_trips_api.list_public_trips(token=host_token, community_id=node_id)
    assert [t.trip_id for t in res.public_trips] == [active]


def test_list_public_trips_uses_timezone(db, frozen_timewarp):
    # Both trips are created before either has started
    frozen_timewarp.freeze_at(datetime(1999, 12, 29, 12, 0, tzinfo=UTC))
    moderator = generate_moderator()
    _, traveler_token = generate_user()
    _, host_token = generate_user()
    node_id = _make_node()  # Europe/Helsinki timezone

    public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=date(1999, 12, 30),
        to_date=date(1999, 12, 31),
        approve_by=moderator,
    )
    ongoing = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=date(2000, 1, 1),
        to_date=date(2000, 1, 2),
        approve_by=moderator,
    ).trip_id

    # 1999-12-31 23:30 UTC == 2000-01-01 01:30 Helsinki
    # First trip is over in Europe/Helsinki, second trip is ongoing
    frozen_timewarp.freeze_at(datetime(1999, 12, 31, 23, 30, tzinfo=UTC))

    res = public_trips_api.list_public_trips(token=host_token, community_id=node_id)
    assert [t.trip_id for t in res.public_trips] == [ongoing]
    assert res.public_trips[0].timezone == "Europe/Helsinki"


def test_list_public_trips_hides_invisible_user(db, moderator):
    traveler, traveler_token = generate_user()
    _, host_token = generate_user()
    node_id = _make_node()

    public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    )

    # soft-delete the traveler
    with session_scope() as session:
        t = session.execute(select(User).where(User.id == traveler.id)).scalar_one()
        t.deleted_at = now()

    res = public_trips_api.list_public_trips(token=host_token, community_id=node_id)
    assert len(res.public_trips) == 0


def test_list_public_trips_pagination(db, moderator):
    _, traveler_token = generate_user()
    _, host_token = generate_user()
    node_id = _make_node()

    trip_ids = [
        public_trips_api.create_public_trip(
            token=traveler_token,
            community_id=node_id,
            from_date=today() + timedelta(days=5 + i * 10),
            to_date=today() + timedelta(days=10 + i * 10),
            approve_by=moderator,
        ).trip_id
        for i in range(5)
    ]

    res = public_trips_api.list_public_trips(token=host_token, community_id=node_id, page_size=2)
    assert [t.trip_id for t in res.public_trips] == [trip_ids[4], trip_ids[3]]
    assert res.next_page_token

    res2 = public_trips_api.list_public_trips(
        token=host_token, community_id=node_id, page_size=2, page_token=res.next_page_token
    )
    assert [t.trip_id for t in res2.public_trips] == [trip_ids[2], trip_ids[1]]
    assert res2.next_page_token

    res3 = public_trips_api.list_public_trips(
        token=host_token, community_id=node_id, page_size=2, page_token=res2.next_page_token
    )
    assert [t.trip_id for t in res3.public_trips] == [trip_ids[0]]
    assert not res3.next_page_token


def _join_community(user_id: int, node_id: int):
    with session_scope() as session:
        cluster_id = session.execute(
            select(Cluster.id).where(Cluster.parent_node_id == node_id).where(Cluster.is_official_cluster)
        ).scalar_one()
        session.add(ClusterSubscription(cluster_id=cluster_id, user_id=user_id, role=ClusterRole.member))


def test_list_my_communities_public_trips(db, frozen_timewarp, moderator):
    _, traveler_token = generate_user()
    viewer, viewer_token = generate_user()
    joined_node_id = _make_node()
    other_node_id = _make_node()
    _join_community(viewer.id, joined_node_id)

    # a past trip
    public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=joined_node_id,
        from_date=today(),
        to_date=today() + timedelta(days=5),
        approve_by=moderator,
    )
    frozen_timewarp.advance(timedelta(days=6))

    # posted first, but starts later
    later = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=joined_node_id,
        from_date=today() + timedelta(days=20),
        to_date=today() + timedelta(days=25),
        approve_by=moderator,
    ).trip_id
    sooner = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=joined_node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=8),
        approve_by=moderator,
    ).trip_id
    # in a community the viewer hasn't joined
    public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=other_node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    )
    # the viewer's own trip
    public_trips_api.create_public_trip(
        token=viewer_token,
        community_id=joined_node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    )
    closed = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=joined_node_id,
        from_date=today() + timedelta(days=40),
        to_date=today() + timedelta(days=45),
        approve_by=moderator,
    ).trip_id
    public_trips_api.update_public_trip(
        token=traveler_token, trip_id=closed, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
    )

    res = public_trips_api.list_my_communities_public_trips(token=viewer_token)
    assert [t.trip_id for t in res.public_trips] == [sooner, later]
    assert not res.next_page_token


def test_list_my_communities_public_trips_same_gender_only(db, moderator):
    _, traveler_token = generate_user(gender="Woman")
    same_gender, same_gender_token = generate_user(gender="Woman")
    diff_gender, diff_gender_token = generate_user(gender="Man")
    node_id = _make_node()
    _join_community(same_gender.id, node_id)
    # community moderators don't bypass the rule here
    _make_node_admin(diff_gender.id, node_id)

    filtered = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        same_gender_only=True,
        approve_by=moderator,
    ).trip_id
    open_trip = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=20),
        to_date=today() + timedelta(days=25),
        approve_by=moderator,
    ).trip_id

    res = public_trips_api.list_my_communities_public_trips(token=same_gender_token)
    assert [t.trip_id for t in res.public_trips] == [filtered, open_trip]

    res = public_trips_api.list_my_communities_public_trips(token=diff_gender_token)
    assert [t.trip_id for t in res.public_trips] == [open_trip]


def test_list_my_communities_public_trips_pagination(db, moderator):
    _, traveler_token = generate_user()
    # a user can't have two overlapping trips in a community, so the same-day trips need another traveler
    _, other_traveler_token = generate_user()
    viewer, viewer_token = generate_user()
    node_id = _make_node()
    _join_community(viewer.id, node_id)

    def trip_starting_in(days: int, token: str = traveler_token) -> int:
        return public_trips_api.create_public_trip(
            token=token,
            community_id=node_id,
            from_date=today() + timedelta(days=days),
            to_date=today() + timedelta(days=days + 3),
            approve_by=moderator,
        ).trip_id

    # created out of date order, with two trips starting the same day
    last = trip_starting_in(30)
    first = trip_starting_in(1)
    same_day_a = trip_starting_in(15)
    same_day_b = trip_starting_in(15, token=other_traveler_token)

    res = public_trips_api.list_my_communities_public_trips(token=viewer_token, page_size=2)
    assert [t.trip_id for t in res.public_trips] == [first, same_day_a]
    assert res.next_page_token

    res = public_trips_api.list_my_communities_public_trips(
        token=viewer_token, page_size=2, page_token=res.next_page_token
    )
    assert [t.trip_id for t in res.public_trips] == [same_day_b, last]
    assert not res.next_page_token


def test_list_public_trips_by_user_self_sees_all(db, frozen_timewarp, moderator):
    user, token = generate_user()
    _, other_token = generate_user()
    node_id = _make_node()

    mine_past = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today(), to_date=today() + timedelta(days=5)
    ).trip_id
    frozen_timewarp.advance(timedelta(days=6))

    mine_active = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id
    mine_closed = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=15), to_date=today() + timedelta(days=20)
    ).trip_id
    public_trips_api.update_public_trip(
        token=token, trip_id=mine_closed, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
    )
    # other user's trip should not be returned
    public_trips_api.create_public_trip(
        token=other_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    )

    res = public_trips_api.list_public_trips_by_user(token=token, user_id=user.id, include_past=True)
    assert {t.trip_id for t in res.public_trips} == {mine_active, mine_closed, mine_past}


def test_list_public_trips_by_user_other_filters_inactive_and_past(db, frozen_timewarp, moderator):
    traveler, traveler_token = generate_user()
    _, viewer_token = generate_user()
    node_id = _make_node()

    # past trip - hidden from others
    public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today(),
        to_date=today() + timedelta(days=5),
        approve_by=moderator,
    )
    frozen_timewarp.advance(timedelta(days=6))

    active = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    ).trip_id
    # closed trip - hidden from others
    closed = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=15),
        to_date=today() + timedelta(days=20),
        approve_by=moderator,
    ).trip_id
    public_trips_api.update_public_trip(
        token=traveler_token, trip_id=closed, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
    )

    res = public_trips_api.list_public_trips_by_user(token=viewer_token, user_id=traveler.id)
    assert [t.trip_id for t in res.public_trips] == [active]


def test_list_public_trips_by_user_invisible_user(db, moderator):
    traveler, traveler_token = generate_user()
    _, viewer_token = generate_user()
    node_id = _make_node()

    public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    )

    # soft-delete the traveler
    with session_scope() as session:
        t = session.execute(select(User).where(User.id == traveler.id)).scalar_one()
        t.deleted_at = now()

    res = public_trips_api.list_public_trips_by_user(token=viewer_token, user_id=traveler.id)
    assert len(res.public_trips) == 0


def test_update_public_trip_close(db):
    user, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id

    res = public_trips_api.update_public_trip(
        token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
    )
    assert res.status == public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED

    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == trip_id)).scalar_one()
        assert trip.status == PublicTripStatus.closed


def test_update_public_trip_reopen(db):
    _, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id
    public_trips_api.update_public_trip(token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED)

    res = public_trips_api.update_public_trip(
        token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST
    )
    assert res.status == public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST

    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == trip_id)).scalar_one()
        assert trip.status == PublicTripStatus.searching_for_host


def test_update_public_trip_cant_reopen_past_trip(db, frozen_timewarp):
    _, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today(), to_date=today() + timedelta(days=5)
    ).trip_id
    public_trips_api.update_public_trip(token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED)
    frozen_timewarp.advance(timedelta(days=6))

    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        public_trips_api.update_public_trip(
            token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST
        )


def test_update_public_trip_close_past_trip_allowed(db, frozen_timewarp):
    # Closing a trip whose dates are in the past is allowed, even though content edits are not.
    _, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today(), to_date=today() + timedelta(days=5)
    ).trip_id
    frozen_timewarp.advance(timedelta(days=6))

    res = public_trips_api.update_public_trip(
        token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
    )
    assert res.status == public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED


def test_update_public_trip_description_only(db):
    _, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id

    updated = VALID_DESCRIPTION + " Updated plans."

    res = public_trips_api.update_public_trip(token=token, trip_id=trip_id, description=updated)
    assert res.trip_id == trip_id
    assert res.description == updated
    # dates should be unchanged
    assert res.from_date == (today() + timedelta(days=5)).isoformat()
    assert res.to_date == (today() + timedelta(days=10)).isoformat()

    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == trip_id)).scalar_one()
        assert trip.description == updated


def test_update_started_public_trip(db):
    user, token = generate_user()
    node_id = _make_node()
    started = today() - timedelta(days=2)
    trip_id = _create_trip_directly(user.id, node_id, started, today() + timedelta(days=10))

    # unchanged dates (as the edit form sends them) are fine, and so is moving the departure
    res = public_trips_api.update_public_trip(
        token=token,
        trip_id=trip_id,
        from_date=started,
        to_date=today() + timedelta(days=12),
        description=VALID_DESCRIPTION,
    )
    assert res.from_date == started.isoformat()
    assert res.to_date == (today() + timedelta(days=12)).isoformat()
    assert res.description == VALID_DESCRIPTION

    # but the arrival can't be moved to another day in the past
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "The arrival date is in the past for this community."):
        public_trips_api.update_public_trip(token=token, trip_id=trip_id, from_date=today() - timedelta(days=1))

    # it can be shortened to end today, but not in the past
    res = public_trips_api.update_public_trip(token=token, trip_id=trip_id, to_date=today())
    assert res.to_date == today().isoformat()
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "The departure date is in the past for this community."):
        public_trips_api.update_public_trip(token=token, trip_id=trip_id, to_date=today() - timedelta(days=1))


def test_update_public_trip_dates(db):
    user, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id

    new_from = today() + timedelta(days=7)
    new_to = today() + timedelta(days=14)

    res = public_trips_api.update_public_trip(token=token, trip_id=trip_id, from_date=new_from, to_date=new_to)
    assert res.from_date == new_from.isoformat()
    assert res.to_date == new_to.isoformat()


@pytest.mark.parametrize(
    "start,end,status,changes",
    [
        (15, 20, PublicTripStatus.searching_for_host, {"from_date": 8}),
        (1, 4, PublicTripStatus.searching_for_host, {"to_date": 6}),
        (15, 20, PublicTripStatus.searching_for_host, {"from_date": 8, "to_date": 12}),
        (8, 12, PublicTripStatus.closed, {"status": public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST}),
        (
            15,
            20,
            PublicTripStatus.closed,
            {"from_date": 8, "status": public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST},
        ),
        (
            15,
            20,
            PublicTripStatus.closed,
            {"from_date": 8, "to_date": 12, "status": public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST},
        ),
    ],
)
def test_update_public_trip_rejects_overlap(db, start, end, status, changes):
    _, token = generate_user()
    node_id = _make_node()
    original_from = today() + timedelta(days=start)
    original_to = today() + timedelta(days=end)
    # created and closed first, since a closed trip may overlap the active one created below
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=original_from, to_date=original_to
    ).trip_id
    if status == PublicTripStatus.closed:
        public_trips_api.update_public_trip(
            token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
        )
    public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    )

    with expect_rpc_error(
        grpc.StatusCode.FAILED_PRECONDITION,
        "You already have an active public trip in this community with overlapping dates.",
    ):
        public_trips_api.update_public_trip(
            token=token,
            trip_id=trip_id,
            from_date=today() + timedelta(days=changes["from_date"]) if "from_date" in changes else None,
            to_date=today() + timedelta(days=changes["to_date"]) if "to_date" in changes else None,
            status=changes.get("status"),
        )

    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == trip_id)).scalar_one()
        assert trip.from_date == original_from
        assert trip.to_date == original_to
        assert trip.status == status


@pytest.mark.parametrize("start,end", [(4, 5), (10, 11)])
@pytest.mark.parametrize("reopen", [False, True])
def test_update_public_trip_back_to_back(db, start, end, reopen):
    _, token = generate_user()
    node_id = _make_node()
    public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    )
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=15), to_date=today() + timedelta(days=20)
    ).trip_id
    if reopen:
        public_trips_api.update_public_trip(
            token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
        )
    new_from = today() + timedelta(days=start)
    new_to = today() + timedelta(days=end)

    res = public_trips_api.update_public_trip(
        token=token,
        trip_id=trip_id,
        from_date=new_from,
        to_date=new_to,
        status=public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST if reopen else None,
    )
    assert res.from_date == new_from.isoformat()
    assert res.to_date == new_to.isoformat()
    assert res.status == public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST


@pytest.mark.parametrize("other_trip", ["different_user", "different_community", "closed"])
def test_update_public_trip_overlap_scope(db, other_trip):
    _, token = generate_user()
    node_id = _make_node()
    other_token = generate_user()[1] if other_trip == "different_user" else token
    other_node_id = _make_node() if other_trip == "different_community" else node_id
    other_trip_id = public_trips_api.create_public_trip(
        token=other_token,
        community_id=other_node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
    ).trip_id
    if other_trip == "closed":
        public_trips_api.update_public_trip(
            token=other_token, trip_id=other_trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
        )
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=15), to_date=today() + timedelta(days=20)
    ).trip_id

    res = public_trips_api.update_public_trip(
        token=token,
        trip_id=trip_id,
        from_date=today() + timedelta(days=6),
        to_date=today() + timedelta(days=9),
    )
    assert res.from_date == (today() + timedelta(days=6)).isoformat()
    assert res.to_date == (today() + timedelta(days=9)).isoformat()


def test_update_public_trip_can_close_overlap(db):
    _, token = generate_user()
    node_id = _make_node()
    public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    )
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=15), to_date=today() + timedelta(days=20)
    ).trip_id

    res = public_trips_api.update_public_trip(
        token=token,
        trip_id=trip_id,
        from_date=today() + timedelta(days=8),
        to_date=today() + timedelta(days=12),
        status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED,
    )
    assert res.status == public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED


def test_update_public_trip_can_edit_closed_overlap(db):
    _, token = generate_user()
    node_id = _make_node()
    public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    )
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=15), to_date=today() + timedelta(days=20)
    ).trip_id
    public_trips_api.update_public_trip(token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED)

    res = public_trips_api.update_public_trip(
        token=token,
        trip_id=trip_id,
        from_date=today() + timedelta(days=6),
        to_date=today() + timedelta(days=9),
    )
    assert res.status == public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
    assert res.from_date == (today() + timedelta(days=6)).isoformat()


@pytest.mark.parametrize("field", ["from_date", "to_date"])
def test_update_public_trip_rejects_same_day(db, field):
    user, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id
    new_date = today() + timedelta(days=10 if field == "from_date" else 5)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        public_trips_api.update_public_trip(
            token=token,
            trip_id=trip_id,
            from_date=new_date if field == "from_date" else None,
            to_date=new_date if field == "to_date" else None,
        )


def test_update_public_trip_cant_reopen_with_same_day_dates(db):
    _, token = generate_user()
    node_id = _make_node()
    trip_date = today() + timedelta(days=5)
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=trip_date, to_date=trip_date + timedelta(days=1)
    ).trip_id
    public_trips_api.update_public_trip(token=token, trip_id=trip_id, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "The departure date must be after the arrival date."):
        public_trips_api.update_public_trip(
            token=token,
            trip_id=trip_id,
            to_date=trip_date,
            status=public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
        )

    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == trip_id)).scalar_one()
        assert trip.status == PublicTripStatus.closed
        assert trip.to_date == trip_date + timedelta(days=1)


def test_update_public_trip_not_owner(db):
    _, token = generate_user()
    _, other_token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
        public_trips_api.update_public_trip(token=other_token, trip_id=trip_id, description="I don't own this!")


def test_update_public_trip_in_past(db, frozen_timewarp):
    _, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today(), to_date=today() + timedelta(days=4)
    ).trip_id
    frozen_timewarp.advance(timedelta(days=6))

    with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
        public_trips_api.update_public_trip(token=token, trip_id=trip_id, description="Too late!")


def test_update_public_trip_date_validation(db):
    user, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id

    # from_date after to_date (using the stored to_date of today+10)
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        public_trips_api.update_public_trip(token=token, trip_id=trip_id, from_date=today() + timedelta(days=20))

    # Empty description
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
        public_trips_api.update_public_trip(token=token, trip_id=trip_id, description="   ")


def test_create_public_trip_description_too_short(db):
    _, token = generate_user()
    node_id = _make_node()

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, lambda d: "150" in d):
        public_trips_api.create_public_trip(token=token, community_id=node_id, description="Too short.")


def test_update_public_trip_description_too_short(db):
    user, token = generate_user()
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, lambda d: "150" in d):
        public_trips_api.update_public_trip(token=token, trip_id=trip_id, description="Too short.")


def test_same_gender_only_create_and_retrieve(db):
    user, token = generate_user(gender="Woman")
    node_id = _make_node()

    res = public_trips_api.create_public_trip(token=token, community_id=node_id, same_gender_only=True)
    assert res.same_gender_only is True

    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == res.trip_id)).scalar_one()
        assert trip.same_gender_only is True


def test_same_gender_only_visibility_list_and_get(db, moderator):
    _, traveler_token = generate_user(gender="Woman")
    _, same_gender_token = generate_user(gender="Woman")
    _, diff_gender_token = generate_user(gender="Man")
    node_id = _make_node()

    filtered_trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        same_gender_only=True,
        approve_by=moderator,
    ).trip_id
    open_trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=20),
        to_date=today() + timedelta(days=25),
        approve_by=moderator,
    ).trip_id

    res = public_trips_api.list_public_trips(token=same_gender_token, community_id=node_id)
    assert {t.trip_id for t in res.public_trips} == {filtered_trip_id, open_trip_id}

    get_res = public_trips_api.get_public_trip(token=same_gender_token, trip_id=filtered_trip_id)
    assert get_res.trip_id == filtered_trip_id
    assert get_res.same_gender_only is True

    res = public_trips_api.list_public_trips(token=diff_gender_token, community_id=node_id)
    assert [t.trip_id for t in res.public_trips] == [open_trip_id]

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
        public_trips_api.get_public_trip(token=diff_gender_token, trip_id=filtered_trip_id)


def test_same_gender_only_moderator_bypass(db, moderator):
    _, traveler_token = generate_user(gender="Woman")
    mod, mod_token = generate_user(gender="Man")
    node_id = _make_node()
    _make_node_admin(mod.id, node_id)

    trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        same_gender_only=True,
        approve_by=moderator,
    ).trip_id

    res = public_trips_api.list_public_trips(token=mod_token, community_id=node_id)
    assert any(t.trip_id == trip_id for t in res.public_trips)

    get_res = public_trips_api.get_public_trip(token=mod_token, trip_id=trip_id)
    assert get_res.trip_id == trip_id


def test_same_gender_only_owner_always_sees_own_trips(db, moderator):
    traveler, traveler_token = generate_user(gender="Woman")
    _, diff_gender_token = generate_user(gender="Man")
    node_id = _make_node()

    trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        same_gender_only=True,
        approve_by=moderator,
    ).trip_id

    # Owner always sees their own trips (is_self path skips the gender filter)
    res = public_trips_api.list_public_trips_by_user(token=traveler_token, user_id=traveler.id)
    assert any(t.trip_id == trip_id for t in res.public_trips)

    # Different-gender viewer doesn't see it on the traveler's profile
    res = public_trips_api.list_public_trips_by_user(token=diff_gender_token, user_id=traveler.id)
    assert not any(t.trip_id == trip_id for t in res.public_trips)


def test_same_gender_only_update(db):
    user, token = generate_user(gender="Woman")
    node_id = _make_node()
    trip_id = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id

    res = public_trips_api.update_public_trip(token=token, trip_id=trip_id, same_gender_only=True)
    assert res.same_gender_only is True

    res = public_trips_api.update_public_trip(token=token, trip_id=trip_id, same_gender_only=False)
    assert res.same_gender_only is False

    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == trip_id)).scalar_one()
        assert trip.same_gender_only is False


def test_list_public_trips_by_user_ascending_order(db):
    user, token = generate_user()
    node_id = _make_node()

    trip_near = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=3), to_date=today() + timedelta(days=5)
    ).trip_id
    trip_far = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=20), to_date=today() + timedelta(days=25)
    ).trip_id
    trip_mid = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=10), to_date=today() + timedelta(days=12)
    ).trip_id

    res = public_trips_api.list_public_trips_by_user(token=token, user_id=user.id, ascending=True)
    trip_ids = [t.trip_id for t in res.public_trips]
    assert trip_ids.index(trip_near) < trip_ids.index(trip_mid) < trip_ids.index(trip_far)

    res_desc = public_trips_api.list_public_trips_by_user(token=token, user_id=user.id, ascending=False)
    trip_ids_desc = [t.trip_id for t in res_desc.public_trips]
    assert trip_ids_desc.index(trip_far) < trip_ids_desc.index(trip_mid) < trip_ids_desc.index(trip_near)


def test_list_public_trips_by_user_status_filter(db):
    user, token = generate_user()
    node_id = _make_node()

    active = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=5), to_date=today() + timedelta(days=10)
    ).trip_id
    closed = public_trips_api.create_public_trip(
        token=token, community_id=node_id, from_date=today() + timedelta(days=15), to_date=today() + timedelta(days=20)
    ).trip_id
    public_trips_api.update_public_trip(token=token, trip_id=closed, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED)

    # Filter to active only
    res = public_trips_api.list_public_trips_by_user(
        token=token, user_id=user.id, statuses_in=[public_trips_pb2.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST]
    )
    assert {t.trip_id for t in res.public_trips} == {active}

    # Filter to closed only
    res = public_trips_api.list_public_trips_by_user(
        token=token, user_id=user.id, statuses_in=[public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED]
    )
    assert {t.trip_id for t in res.public_trips} == {closed}

    # No filter returns all
    res = public_trips_api.list_public_trips_by_user(token=token, user_id=user.id)
    assert {t.trip_id for t in res.public_trips} == {active, closed}


def test_list_public_trips_by_user_include_past(db, frozen_timewarp, moderator):
    user, token = generate_user()
    _, other_token = generate_user()
    node_id = _make_node()

    past = public_trips_api.create_public_trip(
        token=token,
        community_id=node_id,
        from_date=today(),
        to_date=today() + timedelta(days=5),
        approve_by=moderator,
    ).trip_id
    frozen_timewarp.advance(timedelta(days=5))
    ongoing = public_trips_api.create_public_trip(
        token=token,
        community_id=node_id,
        from_date=today(),
        to_date=today() + timedelta(days=3),
        approve_by=moderator,
    ).trip_id
    frozen_timewarp.advance(timedelta(days=1))
    upcoming = public_trips_api.create_public_trip(
        token=token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    ).trip_id

    for viewer_token in (token, other_token):
        res = public_trips_api.list_public_trips_by_user(token=viewer_token, user_id=user.id, ascending=True)
        assert [t.trip_id for t in res.public_trips] == [ongoing, upcoming]

        res = public_trips_api.list_public_trips_by_user(
            token=viewer_token, user_id=user.id, ascending=True, include_past=True
        )
        assert [t.trip_id for t in res.public_trips] == [past, ongoing, upcoming]


def test_list_public_trips_by_user_status_filter_ignored_for_others(db, moderator):
    traveler, traveler_token = generate_user()
    _, viewer_token = generate_user()
    node_id = _make_node()

    active = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    ).trip_id
    closed = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=15),
        to_date=today() + timedelta(days=20),
        approve_by=moderator,
    ).trip_id
    public_trips_api.update_public_trip(
        token=traveler_token, trip_id=closed, status=public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED
    )

    # status_filter is ignored for other users — always returns active+upcoming only
    res = public_trips_api.list_public_trips_by_user(
        token=viewer_token, user_id=traveler.id, statuses_in=[public_trips_pb2.PUBLIC_TRIP_STATUS_CLOSED]
    )
    assert [t.trip_id for t in res.public_trips] == [active]


def test_list_public_trips_by_user_offers_count_owner(db, moderator: Moderator):
    traveler, traveler_token = generate_user()
    host, host_token = generate_user()
    node_id = _make_node()

    trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    ).trip_id

    res = public_trips_api.list_public_trips_by_user(token=traveler_token, user_id=traveler.id)
    trip = next(t for t in res.public_trips if t.trip_id == trip_id)
    assert trip.HasField("offers_count")
    assert trip.offers_count == 0

    # Host creates an offer via a host request linked to the trip
    host_request_id = public_trips_api.offer_to_host(
        token=host_token,
        trip_id=trip_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
    )

    res = public_trips_api.list_public_trips_by_user(token=traveler_token, user_id=traveler.id)
    trip = next(t for t in res.public_trips if t.trip_id == trip_id)
    assert trip.HasField("offers_count")
    assert trip.offers_count == 0

    moderator.approve_host_request(host_request_id)

    res = public_trips_api.list_public_trips_by_user(token=traveler_token, user_id=traveler.id)
    trip = next(t for t in res.public_trips if t.trip_id == trip_id)
    assert trip.HasField("offers_count")
    assert trip.offers_count == 1


def test_list_public_trips_by_user_offers_count_excludes_invisible_offers(db, moderator: Moderator):
    """The count only covers offers the owner can open."""
    traveler, traveler_token = generate_user()
    _hidden_host, hidden_host_token = generate_user()
    banned_host, banned_host_token = generate_user()
    node_id = _make_node()

    trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    ).trip_id

    offer_ids = []
    for token in (hidden_host_token, banned_host_token):
        offer_ids.append(
            public_trips_api.offer_to_host(
                token=token,
                trip_id=trip_id,
                from_date=today() + timedelta(days=5),
                to_date=today() + timedelta(days=10),
            )
        )
    hidden_offer_id = offer_ids[0]

    for offer_id in offer_ids:
        moderator.approve_host_request(offer_id)

    res = public_trips_api.list_public_trips_by_user(token=traveler_token, user_id=traveler.id)
    assert next(t for t in res.public_trips if t.trip_id == trip_id).offers_count == 2

    moderator.hide_host_request(hidden_offer_id)
    with session_scope() as session:
        session.execute(select(User).where(User.id == banned_host.id)).scalar_one().banned_at = now()

    res = public_trips_api.list_public_trips_by_user(token=traveler_token, user_id=traveler.id)
    assert next(t for t in res.public_trips if t.trip_id == trip_id).offers_count == 0


def test_list_public_trips_by_user_offers_count_not_set_for_others(db, moderator):
    traveler, traveler_token = generate_user()
    _, viewer_token = generate_user()
    node_id = _make_node()

    public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    )

    res = public_trips_api.list_public_trips_by_user(token=viewer_token, user_id=traveler.id)
    assert len(res.public_trips) == 1
    assert not res.public_trips[0].HasField("offers_count")


def test_list_public_trips_by_user_offers_count_excludes_cancelled(db, moderator: Moderator):
    traveler, traveler_token = generate_user()
    hosts = [generate_user() for _ in range(5)]
    node_id = _make_node()

    trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    ).trip_id

    for _host, host_token in hosts:
        public_trips_api.offer_to_host(
            token=host_token,
            trip_id=trip_id,
            from_date=today() + timedelta(days=5),
            to_date=today() + timedelta(days=10),
            approve_by=moderator,
        )

    # Set one offer per status, so we cover every status the count has to consider.
    with session_scope() as session:
        offers = (
            session.execute(
                select(HostRequest).where(HostRequest.public_trip_id == trip_id).order_by(HostRequest.conversation_id)
            )
            .scalars()
            .all()
        )
        offers[0].status = HostRequestStatus.pending
        offers[1].status = HostRequestStatus.accepted
        offers[2].status = HostRequestStatus.confirmed
        offers[3].status = HostRequestStatus.rejected
        offers[4].status = HostRequestStatus.cancelled

    res = public_trips_api.list_public_trips_by_user(token=traveler_token, user_id=traveler.id)
    trip = next(t for t in res.public_trips if t.trip_id == trip_id)
    # pending, accepted, confirmed and rejected all count; cancelled does not
    assert trip.offers_count == 4


def test_viewer_host_request_id_reflects_viewers_own_offer(db, moderator):
    _, traveler_token = generate_user()
    host, host_token = generate_user()
    _, other_token = generate_user()
    node_id = _make_node()

    trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
        approve_by=moderator,
    ).trip_id

    # Before offering, the host sees 0.
    res = public_trips_api.list_public_trips(token=host_token, community_id=node_id)
    trip = next(t for t in res.public_trips if t.trip_id == trip_id)
    assert trip.viewer_host_request_id == 0

    # The host makes an offer on the trip.
    host_request_id = public_trips_api.offer_to_host(
        token=host_token,
        trip_id=trip_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
    )

    # The offering host now sees their own host request id (List and Get).
    res = public_trips_api.list_public_trips(token=host_token, community_id=node_id)
    trip = next(t for t in res.public_trips if t.trip_id == trip_id)
    assert trip.viewer_host_request_id == host_request_id

    get_res = public_trips_api.get_public_trip(token=host_token, trip_id=trip_id)
    assert get_res.viewer_host_request_id == host_request_id

    # A different viewer who hasn't offered still sees 0.
    res = public_trips_api.list_public_trips(token=other_token, community_id=node_id)
    trip = next(t for t in res.public_trips if t.trip_id == trip_id)
    assert trip.viewer_host_request_id == 0


def test_create_public_trip_creates_shadowed_moderation_state(db):
    """Creating a trip creates a ModerationState (shadowed) and an initial-review queue item."""
    user, token = generate_user()
    node_id = _make_node()

    res = public_trips_api.create_public_trip(token=token, community_id=node_id)

    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == res.trip_id)).scalar_one()
        state = session.execute(
            select(ModerationState).where(ModerationState.id == trip.moderation_state_id)
        ).scalar_one()
        assert state.object_type == ModerationObjectType.public_trip
        assert state.object_id == trip.id
        assert state.visibility == ModerationVisibility.shadowed

        queue_item = session.execute(
            select(ModerationQueueItem).where(ModerationQueueItem.moderation_state_id == state.id)
        ).scalar_one()
        assert queue_item.trigger == ModerationTrigger.initial_review
        assert queue_item.resolved_by_log_id is None


def test_shadowed_public_trip_visible_to_author_hidden_from_others(db):
    traveler, traveler_token = generate_user()
    _, viewer_token = generate_user()
    node_id = _make_node()

    # new trips are shadowed until a moderator reviews them
    trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
    ).trip_id

    # Author can fetch their own shadowed trip
    res = public_trips_api.get_public_trip(token=traveler_token, trip_id=trip_id)
    assert res.trip_id == trip_id

    # Author sees their shadowed trip in their own listing
    by_user_res = public_trips_api.list_public_trips_by_user(token=traveler_token, user_id=traveler.id)
    assert any(t.trip_id == trip_id for t in by_user_res.public_trips)

    # Other viewers can't see it
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
        public_trips_api.get_public_trip(token=viewer_token, trip_id=trip_id)

    list_res = public_trips_api.list_public_trips(token=viewer_token, community_id=node_id)
    assert not any(t.trip_id == trip_id for t in list_res.public_trips)

    by_user_res = public_trips_api.list_public_trips_by_user(token=viewer_token, user_id=traveler.id)
    assert not any(t.trip_id == trip_id for t in by_user_res.public_trips)


def test_hidden_public_trip_invisible_to_everyone(db, moderator):
    traveler, traveler_token = generate_user()
    _, viewer_token = generate_user()
    node_id = _make_node()

    trip_id = public_trips_api.create_public_trip(
        token=traveler_token,
        community_id=node_id,
        from_date=today() + timedelta(days=5),
        to_date=today() + timedelta(days=10),
    ).trip_id
    moderator.set_visibility(
        moderation_pb2.MODERATION_OBJECT_TYPE_PUBLIC_TRIP, trip_id, moderation_pb2.MODERATION_VISIBILITY_HIDDEN
    )

    # Even author can't read a hidden trip via the public API
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
        public_trips_api.get_public_trip(token=traveler_token, trip_id=trip_id)

    by_user_res = public_trips_api.list_public_trips_by_user(token=traveler_token, user_id=traveler.id)
    assert not any(t.trip_id == trip_id for t in by_user_res.public_trips)

    list_res = public_trips_api.list_public_trips(token=viewer_token, community_id=node_id)
    assert not any(t.trip_id == trip_id for t in list_res.public_trips)


def test_moderator_approval_makes_public_trip_visible(db, moderator):
    user, token = generate_user()
    _, viewer_token = generate_user()
    node_id = _make_node()

    res = public_trips_api.create_public_trip(token=token, community_id=node_id)

    # Before approval (shadowed): hidden from other users
    list_res = public_trips_api.list_public_trips(token=viewer_token, community_id=node_id)
    assert not any(t.trip_id == res.trip_id for t in list_res.public_trips)

    moderator.approve_public_trip(res.trip_id)

    # After approval: visible to everyone
    list_res = public_trips_api.list_public_trips(token=viewer_token, community_id=node_id)
    assert any(t.trip_id == res.trip_id for t in list_res.public_trips)

    get_res = public_trips_api.get_public_trip(token=viewer_token, trip_id=res.trip_id)
    assert get_res.trip_id == res.trip_id

    # ... and the initial-review queue item is resolved, so the trip leaves the queue
    with session_scope() as session:
        trip = session.execute(select(PublicTrip).where(PublicTrip.id == res.trip_id)).scalar_one()
        queue_item = session.execute(
            select(ModerationQueueItem).where(ModerationQueueItem.moderation_state_id == trip.moderation_state_id)
        ).scalar_one()
        assert queue_item.resolved_by_log_id is not None
