from datetime import UTC, date, datetime, timedelta
from typing import Any

import grpc
import pytest
from google.protobuf import empty_pb2
from sqlalchemy import update

from couchers.db import session_scope
from couchers.helpers.countries import country_for_point
from couchers.helpers.year_recap import (
    _Messages,
    _personality,
    _reference_words,
    _stamps,
    _Stay,
    _YearFacts,
    lookback_personality,
    recap_period_end,
    recap_year,
)
from couchers.models import (
    Conversation,
    FriendRelationship,
    HostRequest,
    HostRequestStatus,
    LanguageFluency,
    Message,
    MessageType,
    ModerationObjectType,
    ModerationState,
    ModerationVisibility,
    StayProposalKind,
)
from couchers.moderation.utils import create_moderation
from couchers.proto import account_pb2
from couchers.utils import create_coordinate
from tests.fixtures.api import communities as communities_api
from tests.fixtures.api import discussions as discussions_api
from tests.fixtures.api import threads as threads_api
from tests.fixtures.db import generate_moderator, generate_user, make_friends, make_user_invisible, make_volunteer
from tests.fixtures.feature_flags import FeatureFlags
from tests.fixtures.rpc_errors import expect_rpc_error
from tests.fixtures.sessions import account_session
from tests.fixtures.timewarp import FrozenTimewarp
from tests.test_communities import create_community

Stamp = account_pb2.YearRecapStamp
Personality = account_pb2.YearRecapPersonality

NOW = datetime(2026, 12, 15, 12, tzinfo=UTC)
LONDON = (51.51, -0.13)
HELSINKI = (60.17, 24.94)


def _add_stay(
    *,
    surfer_user_id: int,
    host_user_id: int,
    from_date: date,
    nights: int = 2,
    location: tuple[float, float] = LONDON,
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


def _get_recap(token: str) -> account_pb2.YearRecap:
    with account_session(token) as account:
        recap: account_pb2.YearRecap = account.GetYearRecap(empty_pb2.Empty())
    return recap


def _stay(from_date: date, *, nights: int = 2, other_user_id: int = 1, ahead: int = 14) -> _Stay:
    return _Stay(
        other_user_id=other_user_id,
        city="London",
        lat=LONDON[0],
        lng=LONDON[1],
        from_date=from_date,
        to_date=from_date + timedelta(days=nights),
        requested=from_date - timedelta(days=ahead),
        tzid="Europe/London",
    )


def test_country_for_point():
    assert country_for_point("Europe/Berlin", 52.52, 13.40) == "DE"
    assert country_for_point("Europe/Amsterdam", 52.37, 4.90) == "NL"
    # Kosovo shares Serbia's time zone, so it's told apart by its outline
    assert country_for_point("Europe/Belgrade", 42.66, 21.17) == "XK"  # Pristina
    assert country_for_point("Europe/Belgrade", 44.82, 20.46) == "RS"  # Belgrade
    assert country_for_point(None, 0, 0) is None
    assert country_for_point("Etc/UTC", 0, 0) is None


def test_recap_period():
    assert recap_year() == 2026
    assert recap_period_end() == datetime(2026, 12, 6, tzinfo=UTC)


def test_GetYearRecap_disabled(db):
    _, token = generate_user()
    with account_session(token) as account:
        with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, "Your year in review isn't available right now."):
            account.GetYearRecap(empty_pb2.Empty())


def test_GetYearRecap_stays(db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(NOW)

    user, token = generate_user()
    london_guest, _ = generate_user(
        geom=create_coordinate(*LONDON), language_abilities=[("fin", LanguageFluency.fluent)]
    )
    helsinki_guest, _ = generate_user(geom=create_coordinate(*HELSINKI))
    banned_guest, _ = generate_user(geom=create_coordinate(*HELSINKI))
    london_host, _ = generate_user(language_abilities=[("fra", LanguageFluency.fluent)])
    helsinki_host, _ = generate_user()

    _add_stay(surfer_user_id=london_guest.id, host_user_id=user.id, from_date=date(2026, 2, 1), nights=3)
    _add_stay(surfer_user_id=helsinki_guest.id, host_user_id=user.id, from_date=date(2026, 5, 1), nights=1)
    _add_stay(surfer_user_id=banned_guest.id, host_user_id=user.id, from_date=date(2026, 6, 1))
    _add_stay(surfer_user_id=user.id, host_user_id=london_host.id, from_date=date(2026, 3, 1), location=LONDON)
    _add_stay(
        surfer_user_id=user.id,
        host_user_id=helsinki_host.id,
        from_date=date(2026, 4, 1),
        location=HELSINKI,
        city="Helsinki",
    )
    # not counted: last year, and not accepted
    _add_stay(surfer_user_id=user.id, host_user_id=london_host.id, from_date=date(2025, 6, 1))
    _add_stay(
        surfer_user_id=user.id,
        host_user_id=london_host.id,
        from_date=date(2026, 7, 1),
        status=HostRequestStatus.pending,
    )
    # counted: a stay planned after the end date, already accepted (and over Christmas)
    _add_stay(
        surfer_user_id=user.id,
        host_user_id=helsinki_host.id,
        from_date=date(2026, 12, 22),
        location=HELSINKI,
        city="Helsinki",
        status=HostRequestStatus.accepted,
    )
    make_user_invisible(banned_guest.id)

    recap = _get_recap(token)

    assert recap.year == 2026
    assert recap.hosting.guests == 2
    assert recap.hosting.nights == 4
    assert list(recap.hosting.guest_country_codes) == ["FI", "GB"]
    assert recap.surfing.stays == 3
    assert recap.surfing.nights == 6
    assert [(stop.city, stop.country_code, stop.from_date) for stop in recap.surfing.route] == [
        ("London", "GB", "2026-03-01"),
        ("Helsinki", "FI", "2026-04-01"),
        ("Helsinki", "FI", "2026-12-22"),
    ]
    assert recap.surfing.route[1].lat == 60.2
    assert recap.surfing.distance_km == pytest.approx(1820, abs=20)
    assert {"fin", "fra"} <= set(recap.people.languages_met)
    # 3 stays, each requested 30 days ahead
    assert recap.personality == Personality.YEAR_RECAP_PERSONALITY_SPREADSHEET_TRAVELLER
    assert Stamp.YEAR_RECAP_STAMP_HOLIDAY_HERO in recap.stamps
    # stays this year, so they didn't fall off
    assert not recap.HasField("lookback")
    assert recap.together.stays >= 4


NEW_YORK = (40.71, -73.97)


def test_GetYearRecap_fell_off(db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(NOW)

    # everyone lives in New York unless given another home
    user, token = generate_user()
    london_guest, _ = generate_user(geom=create_coordinate(*LONDON))
    helsinki_host, _ = generate_user(geom=create_coordinate(*HELSINKI))
    neighbour, _ = generate_user()
    traveller, _ = generate_user(geom=create_coordinate(*LONDON))

    _add_stay(surfer_user_id=user.id, host_user_id=helsinki_host.id, from_date=date(2023, 6, 1), location=HELSINKI)
    _add_stay(
        surfer_user_id=london_guest.id,
        host_user_id=user.id,
        from_date=date(2024, 3, 10),
        location=NEW_YORK,
        city="New York",
    )
    # someone asked the neighbour for a couch near the member's home this year
    _add_stay(
        surfer_user_id=traveller.id,
        host_user_id=neighbour.id,
        from_date=date(2026, 12, 20),
        location=NEW_YORK,
        city="New York",
        status=HostRequestStatus.pending,
    )

    recap = _get_recap(token)

    assert recap.HasField("lookback")
    lookback = recap.lookback
    assert (lookback.since_year, lookback.last_stay_year) == (2023, 2024)
    assert (lookback.guests_hosted, lookback.nights_hosted, lookback.stays) == (1, 2, 1)
    assert list(lookback.guest_country_codes) == ["GB"]
    assert list(lookback.countries_visited) == ["FI"]
    assert lookback.memory == account_pb2.YearRecapMemory(
        month="2024-03", city="New York", country_code="US", as_host=True, guest_country_code="GB"
    )
    # the neighbour joined after the member's last stay; the others live elsewhere
    assert lookback.members_joined_near_you == 1
    assert lookback.requests_near_you == 1
    assert recap.personality == Personality.YEAR_RECAP_PERSONALITY_COMEBACK_ERA


def test_lookback_personality():
    assert (
        lookback_personality(account_pb2.YearRecapLookback(guests_hosted=30))
        == Personality.YEAR_RECAP_PERSONALITY_COUCH_LEGEND
    )
    assert (
        lookback_personality(account_pb2.YearRecapLookback(guests_hosted=29, stays=12))
        == Personality.YEAR_RECAP_PERSONALITY_COMEBACK_ERA
    )


def test_GetYearRecap_new_friends(db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(NOW)

    user, token = generate_user()
    this_year, _ = generate_user(geom=create_coordinate(*HELSINKI))
    last_year, _ = generate_user(geom=create_coordinate(*LONDON))
    make_friends(user, this_year)
    make_friends(last_year, user)
    with session_scope() as session:
        for friend, responded in (
            (this_year, datetime(2026, 3, 1, tzinfo=UTC)),
            (last_year, datetime(2025, 3, 1, tzinfo=UTC)),
        ):
            session.execute(
                update(FriendRelationship)
                .where((FriendRelationship.from_user_id == friend.id) | (FriendRelationship.to_user_id == friend.id))
                .values(time_responded=responded)
            )

    recap = _get_recap(token)

    assert recap.people.new_friends == 1
    assert list(recap.people.friend_country_codes) == ["FI", "GB"]


def test_GetYearRecap_refreshed_daily_before_end_date(db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(datetime(2026, 11, 15, 12, tzinfo=UTC))

    user, token = generate_user()
    guest, _ = generate_user()
    assert _get_recap(token).hosting.guests == 0

    _add_stay(surfer_user_id=guest.id, host_user_id=user.id, from_date=date(2026, 11, 1))
    # still the saved recap
    assert _get_recap(token).hosting.guests == 0

    frozen_timewarp.advance(timedelta(days=1, minutes=1))
    assert _get_recap(token).hosting.guests == 1


def test_GetYearRecap_final_after_end_date(db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(NOW)

    user, token = generate_user()
    guest, _ = generate_user()
    assert _get_recap(token).hosting.guests == 0

    # a stay accepted afterwards doesn't change the saved recap
    _add_stay(surfer_user_id=guest.id, host_user_id=user.id, from_date=date(2026, 12, 1))
    frozen_timewarp.advance(timedelta(days=2))
    assert _get_recap(token).hosting.guests == 0


def test_GetYearRecap_worked_out_again_after_version_bump(
    db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp, monkeypatch: pytest.MonkeyPatch
):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(NOW)

    user, token = generate_user()
    guest, _ = generate_user()
    assert _get_recap(token).hosting.guests == 0

    _add_stay(surfer_user_id=guest.id, host_user_id=user.id, from_date=date(2026, 12, 1))
    assert _get_recap(token).hosting.guests == 0

    monkeypatch.setattr("couchers.servicers.account.YEAR_RECAP_VERSION", 2)
    assert _get_recap(token).hosting.guests == 1


def test_GetYearRecap_volunteers_only(db, feature_flags: FeatureFlags):
    feature_flags.set_definition(
        "couchers_year_recap_enabled",
        {"defaultValue": False, "rules": [{"condition": {"is_volunteer": True}, "force": True}]},
    )
    volunteer, volunteer_token = generate_user()
    with session_scope() as session:
        session.add(make_volunteer(user_id=volunteer.id, role="Tester", started_volunteering=date(2020, 6, 1)))
    _, token = generate_user()

    assert _get_recap(volunteer_token).year == 2026
    with account_session(token) as account:
        with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, "Your year in review isn't available right now."):
            account.GetYearRecap(empty_pb2.Empty())


def test_GetYearRecap_footsteps(db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(NOW)

    user, token = generate_user()
    london_host, _ = generate_user()
    helsinki_host, _ = generate_user()
    _add_stay(surfer_user_id=user.id, host_user_id=london_host.id, from_date=date(2026, 3, 1), location=LONDON)
    _add_stay(
        surfer_user_id=user.id,
        host_user_id=helsinki_host.id,
        from_date=date(2026, 4, 1),
        location=HELSINKI,
        city="Helsinki",
    )
    # someone got to London first; the London host hosts them after us
    early, _ = generate_user()
    _add_stay(surfer_user_id=early.id, host_user_id=generate_user()[0].id, from_date=date(2026, 2, 1))
    _add_stay(surfer_user_id=early.id, host_user_id=london_host.id, from_date=date(2026, 6, 1))
    # four more members in both cities: five including `early`, who also gets to Helsinki
    for traveller in [early] + [generate_user()[0] for _ in range(4)]:
        _add_stay(
            surfer_user_id=traveller.id, host_user_id=helsinki_host.id, from_date=date(2026, 8, 1), location=HELSINKI
        )
        if traveller is not early:
            _add_stay(surfer_user_id=traveller.id, host_user_id=generate_user()[0].id, from_date=date(2026, 9, 1))

    footsteps = _get_recap(token).footsteps

    assert list(footsteps.trailblazer_cities) == ["Helsinki"]
    assert footsteps.members_in_your_cities == 5
    assert footsteps.travellers_your_hosts_hosted == 6


def test_GetYearRecap_hides_small_footsteps_counts(db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(NOW)

    user, token = generate_user()
    _add_stay(surfer_user_id=user.id, host_user_id=generate_user()[0].id, from_date=date(2026, 3, 1))
    _add_stay(
        surfer_user_id=user.id,
        host_user_id=generate_user()[0].id,
        from_date=date(2026, 4, 1),
        location=HELSINKI,
        city="Helsinki",
    )
    for _ in range(4):
        traveller, _ = generate_user()
        _add_stay(surfer_user_id=traveller.id, host_user_id=generate_user()[0].id, from_date=date(2026, 5, 1))
        _add_stay(
            surfer_user_id=traveller.id,
            host_user_id=generate_user()[0].id,
            from_date=date(2026, 6, 1),
            location=HELSINKI,
        )

    assert _get_recap(token).footsteps.members_in_your_cities == 0


def test_GetYearRecap_communities_joined(db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(datetime(2026, 11, 15, 12, tzinfo=UTC))

    user, token = generate_user()
    admin, _ = generate_user()
    with session_scope() as session:
        kept = create_community(session, 0, 10, "Kept", [admin], [], None).id
        left = create_community(session, 20, 30, "Left", [admin], [], None).id
    communities_api.join_community(token=token, community_id=kept)
    communities_api.join_community(token=token, community_id=left)
    communities_api.leave_community(token=token, community_id=left)

    assert _get_recap(token).community.communities_joined == 1


def test_GetYearRecap_discussions(db, feature_flags: FeatureFlags, frozen_timewarp: FrozenTimewarp):
    feature_flags.set("couchers_year_recap_enabled", True)
    frozen_timewarp.freeze_at(datetime(2026, 11, 15, 12, tzinfo=UTC))

    moderator = generate_moderator()
    user, token = generate_user()
    other, other_token = generate_user()
    with session_scope() as session:
        community_id = create_community(session, 0, 10, "Community", [user], [other], None).id

    # commented on twice: counted once
    commented = discussions_api.create_discussion(
        token=other_token, owner_community_id=community_id, approve_by=moderator
    )
    threads_api.post_reply(token=token, thread_id=commented.thread.thread_id, approve_by=moderator)
    threads_api.post_reply(token=token, thread_id=commented.thread.thread_id, approve_by=moderator)
    # started
    discussions_api.create_discussion(token=token, owner_community_id=community_id, approve_by=moderator)
    # replied to someone else's comment
    replied = discussions_api.create_discussion(
        token=other_token, owner_community_id=community_id, approve_by=moderator
    )
    comment_id = threads_api.post_reply(token=other_token, thread_id=replied.thread.thread_id, approve_by=moderator)
    threads_api.post_reply(token=token, thread_id=comment_id, approve_by=moderator)
    # not counted: someone else's discussion they didn't post in
    discussions_api.create_discussion(token=other_token, owner_community_id=community_id, approve_by=moderator)

    assert _get_recap(token).community.discussions == 3


def test_reference_words():
    texts = [
        "Sam is so kind and an AMAZING COOK. Easy going too!",
        "Kind, funny and really easy-going.",
        "Fun weekend, very kind host.",
    ]
    assert _reference_words(texts) == ["kind", "easy-going", "amazing cook", "fun", "funny"]


def _facts(**overrides: Any) -> _YearFacts:
    defaults: dict[str, Any] = dict(
        user_id=1,
        year=2026,
        joined=datetime(2020, 6, 1, tzinfo=UTC),
        birthdate=date(1990, 7, 15),
        home_lat=0.0,
        has_pets=False,
        hosted=[],
        surfed=[],
        guest_countries=set(),
        guest_languages=set(),
        new_friends=0,
        references_received=0,
        members_invited=0,
        messages=_Messages(count=0, after_midnight=0, early_morning=0, average_length=0),
        attended_event_communities=[],
        organized_event_attendees=[],
        discussions=0,
        first_stay_ever=None,
        requests_received=0,
        response_rate=0,
        response_time_66p=None,
    )
    return _YearFacts(**(defaults | overrides))


def test_stamps():
    hosted = [
        _stay(date(2026, 1, 2), other_user_id=1, ahead=1),
        _stay(date(2026, 1, 9), other_user_id=1, ahead=2),
        _stay(date(2026, 1, 16), other_user_id=2, ahead=0, nights=1),
    ]
    surfed = [_stay(date(2026, 12, 23), other_user_id=3, ahead=90, nights=7)]
    stamps = _stamps(
        _facts(
            hosted=hosted,
            surfed=surfed,
            guest_countries={"GB"},
            references_received=10,
            messages=_Messages(count=20, after_midnight=5, early_morning=0, average_length=50),
            organized_event_attendees=[20],
            first_stay_ever=date(2026, 1, 2),
        )
    )
    assert set(stamps) == {
        Stamp.YEAR_RECAP_STAMP_LIFESAVER,
        Stamp.YEAR_RECAP_STAMP_REFERENCE_ROYALTY,
        Stamp.YEAR_RECAP_STAMP_NIGHT_OWL,
        Stamp.YEAR_RECAP_STAMP_PLANNER,
        Stamp.YEAR_RECAP_STAMP_BASICALLY_A_ROOMMATE,
        # 2026-01-02, 2026-01-09 and 2026-01-16 are Fridays
        Stamp.YEAR_RECAP_STAMP_WEEKEND_WARRIOR,
        Stamp.YEAR_RECAP_STAMP_COUCH_BOOMERANG,
        Stamp.YEAR_RECAP_STAMP_HOLIDAY_HERO,
        Stamp.YEAR_RECAP_STAMP_COUCH_DEBUT,
        Stamp.YEAR_RECAP_STAMP_PARTY_STARTER,
    }


def test_more_stamps():
    stamps = _stamps(
        _facts(
            # Helsinki home, a February stay in London is not far enough south; one in Lisbon is
            home_lat=HELSINKI[0],
            has_pets=True,
            birthdate=date(1992, 2, 29),
            hosted=[_stay(date(2026, 2, 27), nights=2)],
            surfed=[
                _stay(date(2026, 2, 10)),
                _Stay(
                    other_user_id=5,
                    city="Lisbon",
                    lat=38.7,
                    lng=-9.1,
                    from_date=date(2026, 2, 20),
                    to_date=date(2026, 2, 22),
                    requested=date(2026, 1, 1),
                    tzid="Europe/Lisbon",
                ),
            ],
            attended_event_communities=[1, 2, 2, 3],
            requests_received=5,
            response_rate=1.0,
            response_time_66p=timedelta(minutes=45),
        )
    )
    assert {
        Stamp.YEAR_RECAP_STAMP_SUN_CHASER,
        Stamp.YEAR_RECAP_STAMP_PET_COMMITTEE,
        Stamp.YEAR_RECAP_STAMP_BIRTHDAY_ON_A_COUCH,
        Stamp.YEAR_RECAP_STAMP_EVENT_TOURIST,
        Stamp.YEAR_RECAP_STAMP_SPEEDY_REPLIER,
        Stamp.YEAR_RECAP_STAMP_GHOST_BUSTER,
    } <= set(stamps)

    assert not set(_stamps(_facts(home_lat=HELSINKI[0], surfed=[_stay(date(2026, 2, 10))]))) & {
        Stamp.YEAR_RECAP_STAMP_SUN_CHASER
    }


@pytest.mark.parametrize(
    "overrides,expected",
    [
        # 3 guests and 12 stays as a surfer: stands out as a surfer, not for doing both
        (
            dict(
                hosted=[_stay(date(2026, 3, 1), other_user_id=i) for i in range(3)],
                surfed=[_stay(date(2026, 4, 1), other_user_id=100 + i) for i in range(12)],
            ),
            Personality.YEAR_RECAP_PERSONALITY_PROFESSIONAL_SOFA_TESTER,
        ),
        # the same amount of both: doing both wins
        (
            dict(
                hosted=[_stay(date(2026, 3, 1), other_user_id=i) for i in range(3)],
                surfed=[_stay(date(2026, 4, 1), other_user_id=100 + i) for i in range(3)],
            ),
            Personality.YEAR_RECAP_PERSONALITY_KARMA_FARMER,
        ),
        (
            dict(hosted=[_stay(date(2026, 3, 1), other_user_id=i) for i in range(6)]),
            Personality.YEAR_RECAP_PERSONALITY_HOTELS_COULD_NEVER,
        ),
        (
            dict(surfed=[_stay(date(2026, 4, 1), other_user_id=100 + i, ahead=0) for i in range(3)]),
            Personality.YEAR_RECAP_PERSONALITY_CHAOS_TRAVELLER,
        ),
        (dict(discussions=10), Personality.YEAR_RECAP_PERSONALITY_COMMENT_SECTION_CELEBRITY),
        (dict(attended_event_communities=[1, 2, 3]), Personality.YEAR_RECAP_PERSONALITY_GROUP_CHAT_ADMIN),
        (
            dict(messages=_Messages(count=20, after_midnight=10, early_morning=0, average_length=50)),
            Personality.YEAR_RECAP_PERSONALITY_THREE_AM_PHILOSOPHER,
        ),
        # not enough of anything
        (dict(hosted=[_stay(date(2026, 3, 1))]), Personality.YEAR_RECAP_PERSONALITY_HOTELS_COULD_NEVER),
        (dict(joined=datetime(2026, 6, 1, tzinfo=UTC)), Personality.YEAR_RECAP_PERSONALITY_FRESH_COUCH),
        (dict(), Personality.YEAR_RECAP_PERSONALITY_PLANNING_ERA),
    ],
)
def test_personality(overrides, expected):
    assert _personality(_facts(**overrides)) == expected


def test_personality_close_calls_are_random_but_stable():
    # 3 guests and 3 events: equally good at both
    overrides = dict(
        hosted=[_stay(date(2026, 3, 1), other_user_id=i) for i in range(3)], attended_event_communities=[1, 2, 3]
    )
    picks = {user_id: _personality(_facts(user_id=user_id, **overrides)) for user_id in range(1, 51)}
    assert set(picks.values()) == {
        Personality.YEAR_RECAP_PERSONALITY_HOTELS_COULD_NEVER,
        Personality.YEAR_RECAP_PERSONALITY_GROUP_CHAT_ADMIN,
    }
    # the same member always gets the same one
    assert all(_personality(_facts(user_id=user_id, **overrides)) == pick for user_id, pick in picks.items())
