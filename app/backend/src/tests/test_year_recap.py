import json
from datetime import UTC, date, datetime
from typing import Any

import grpc
from sqlalchemy import select

from couchers.db import session_scope
from couchers.helpers.year_recap import EXCLUDED_PLACES_FLAG, recap_period_end, recap_year
from couchers.models import YearRecapSnapshot
from couchers.proto import editor_pb2, year_recap_pb2
from tests.fixtures.api import year_recap as year_recap_api
from tests.fixtures.db import generate_user, make_volunteer
from tests.fixtures.feature_flags import FeatureFlags
from tests.fixtures.rpc_errors import expect_rpc_error
from tests.fixtures.sessions import real_editor_session
from tests.test_communities import create_community

CityCardKind = year_recap_pb2.YearRecapCityCardKind


def _save(
    super_token: str, recaps: list[tuple[int, year_recap_pb2.YearRecap, dict[str, Any]]], version: int = 1
) -> None:
    with real_editor_session(super_token) as editor_api:
        editor_api.SaveYearRecaps(
            editor_pb2.SaveYearRecapsReq(
                year=recap_year(),
                version=version,
                recaps=[
                    editor_pb2.SavedYearRecap(user_id=user_id, recap=recap, highlights_json=json.dumps(highlights))
                    for user_id, recap, highlights in recaps
                ],
            )
        )


def test_recap_period():
    assert recap_year() == 2026
    assert recap_period_end() == datetime(2026, 12, 6, tzinfo=UTC)


def test_GetYearRecap_disabled(db):
    _, token = generate_user()
    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, "Your year in review isn't available right now."):
        year_recap_api.get_year_recap(token)


def test_GetYearRecap_not_found(db, feature_flags: FeatureFlags):
    feature_flags.set("couchers_year_recap_enabled", True)
    _, token = generate_user()
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "You don't have a year in review."):
        year_recap_api.get_year_recap(token)


def test_SaveYearRecaps(db, feature_flags: FeatureFlags):
    feature_flags.set("couchers_year_recap_enabled", True)
    _, super_token = generate_user(is_superuser=True)
    user, token = generate_user()
    other, other_token = generate_user()

    _save(
        super_token,
        [
            (user.id, year_recap_pb2.YearRecap(year=2026, city="Berlin"), {"personality": "planning_era"}),
            (other.id, year_recap_pb2.YearRecap(year=2026, city="Lisbon"), {}),
        ],
    )
    assert year_recap_api.get_year_recap(token).city == "Berlin"
    assert year_recap_api.get_year_recap(other_token).city == "Lisbon"

    # saving again replaces it
    _save(
        super_token,
        [(user.id, year_recap_pb2.YearRecap(year=2026, city="Porto"), {"personality": "local"})],
        version=2,
    )
    assert year_recap_api.get_year_recap(token).city == "Porto"
    with session_scope() as session:
        version, highlights = session.execute(
            select(YearRecapSnapshot.version, YearRecapSnapshot.highlights).where(YearRecapSnapshot.user_id == user.id)
        ).one()
    assert version == 2
    assert highlights == {"personality": "local"}


def test_SaveYearRecaps_needs_an_object_for_highlights(db):
    _, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()
    with real_editor_session(super_token) as editor_api:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Each recap's highlights must be a JSON object."):
            editor_api.SaveYearRecaps(
                editor_pb2.SaveYearRecapsReq(
                    year=2026, recaps=[editor_pb2.SavedYearRecap(user_id=user.id, highlights_json="[]")]
                )
            )


def test_SaveYearRecaps_editors_only(db):
    user, token = generate_user()
    with real_editor_session(token) as editor_api:
        with expect_rpc_error(grpc.StatusCode.PERMISSION_DENIED):
            editor_api.SaveYearRecaps(
                editor_pb2.SaveYearRecapsReq(year=2026, recaps=[editor_pb2.SavedYearRecap(user_id=user.id)])
            )


def test_GetYearRecap_volunteers_only(db, feature_flags: FeatureFlags):
    feature_flags.set_definition(
        "couchers_year_recap_enabled",
        {"defaultValue": False, "rules": [{"condition": {"is_volunteer": True}, "force": True}]},
    )
    _, super_token = generate_user(is_superuser=True)
    volunteer, volunteer_token = generate_user()
    with session_scope() as session:
        session.add(make_volunteer(user_id=volunteer.id, role="Tester", started_volunteering=date(2020, 6, 1)))
    user, token = generate_user()
    _save(super_token, [(member.id, year_recap_pb2.YearRecap(year=2026), {}) for member in (volunteer, user)])

    assert year_recap_api.get_year_recap(volunteer_token).year == 2026
    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, "Your year in review isn't available right now."):
        year_recap_api.get_year_recap(token)


def test_GetYearRecap_excluded_places(db, feature_flags: FeatureFlags):
    feature_flags.set("couchers_year_recap_enabled", True)
    _, super_token = generate_user(is_superuser=True)
    admin, _ = generate_user()
    user, token = generate_user()
    with session_scope() as session:
        world = create_community(session, 0, 100, "World", [admin], [], None)
        country = create_community(session, 0, 50, "Excluded country", [admin], [], world)
        city = create_community(session, 0, 10, "Excluded city", [admin], [], country)
        towns = [create_community(session, 60 + i, 61 + i, f"Town {i}", [admin], [], world) for i in range(12)]
        country_id = country.id
        excluded = year_recap_pb2.YearRecapPlace(community_id=city.id, name="Excluded city")
        places = [year_recap_pb2.YearRecapPlace(community_id=town.id, name=f"Town {i}") for i, town in enumerate(towns)]

    recap = year_recap_pb2.YearRecap(
        year=2026,
        city_card=year_recap_pb2.YearRecapCityCard(kind=CityCardKind.YEAR_RECAP_CITY_CARD_KIND_CALLING, place=excluded),
        hosts_say_yes=[year_recap_pb2.YearRecapHostsSayYes(place=place) for place in [excluded, *places[:4]]],
        together=year_recap_pb2.YearRecapTogether(
            rising_stars=[year_recap_pb2.YearRecapRisingStar(place=place) for place in [excluded, *places]],
            most_active_discussions=[excluded, *places],
        ),
        # 11th of the rising stars, so in the top 10 only once the excluded one is gone
        corner=year_recap_pb2.YearRecapCorner(place=places[9]),
    )
    _save(super_token, [(user.id, recap, {})])

    # nothing excluded: lists are cut to size
    served = year_recap_api.get_year_recap(token)
    assert served.city_card.place.community_id == excluded.community_id
    assert len(served.hosts_say_yes) == 3
    assert len(served.together.rising_stars) == 10
    assert not served.corner.rising_star

    # excluding a country leaves out everywhere in it
    feature_flags.set(EXCLUDED_PLACES_FLAG, [country_id])
    served = year_recap_api.get_year_recap(token)
    assert not served.HasField("city_card")
    assert [city.place.name for city in served.hosts_say_yes] == ["Town 0", "Town 1", "Town 2"]
    assert [star.place.name for star in served.together.rising_stars] == [f"Town {i}" for i in range(10)]
    assert [place.name for place in served.together.most_active_discussions] == [f"Town {i}" for i in range(10)]
    assert served.corner.rising_star
