from datetime import UTC, date, datetime

import grpc
from google.protobuf import empty_pb2
from sqlalchemy import select

from couchers.db import session_scope
from couchers.helpers.year_recap import recap_period_end, recap_year
from couchers.models import YearRecapSnapshot
from couchers.proto import account_pb2, editor_pb2
from tests.fixtures.db import generate_user, make_volunteer
from tests.fixtures.feature_flags import FeatureFlags
from tests.fixtures.rpc_errors import expect_rpc_error
from tests.fixtures.sessions import account_session, real_editor_session


def _get_year_recap(token: str) -> account_pb2.YearRecap:
    with account_session(token) as account:
        recap: account_pb2.YearRecap = account.GetYearRecap(empty_pb2.Empty())
    return recap


def _save(super_token: str, recaps: list[tuple[int, account_pb2.YearRecap]], version: int = 1) -> None:
    with real_editor_session(super_token) as editor_api:
        editor_api.SaveYearRecaps(
            editor_pb2.SaveYearRecapsReq(
                year=recap_year(),
                version=version,
                recaps=[editor_pb2.SavedYearRecap(user_id=user_id, recap=recap) for user_id, recap in recaps],
            )
        )


def test_recap_period():
    assert recap_year() == 2026
    assert recap_period_end() == datetime(2026, 12, 19, tzinfo=UTC)


def test_GetYearRecap_disabled(db):
    _, token = generate_user()
    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, "Your year in review isn't available right now."):
        _get_year_recap(token)


def test_GetYearRecap_not_found(db, feature_flags: FeatureFlags):
    feature_flags.set("couchers_year_recap_enabled", True)
    _, token = generate_user()
    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "You don't have a year in review."):
        _get_year_recap(token)


def test_SaveYearRecaps(db, feature_flags: FeatureFlags):
    feature_flags.set("couchers_year_recap_enabled", True)
    _, super_token = generate_user(is_superuser=True)
    user, token = generate_user()
    other, other_token = generate_user()

    _save(
        super_token,
        [
            (user.id, account_pb2.YearRecap(year=2026, city="Berlin")),
            (other.id, account_pb2.YearRecap(year=2026, city="Lisbon")),
        ],
    )
    assert _get_year_recap(token).city == "Berlin"
    assert _get_year_recap(other_token).city == "Lisbon"

    # saving again replaces it
    _save(
        super_token,
        [(user.id, account_pb2.YearRecap(year=2026, city="Porto"))],
        version=2,
    )
    assert _get_year_recap(token).city == "Porto"
    with session_scope() as session:
        version = session.execute(
            select(YearRecapSnapshot.version).where(YearRecapSnapshot.user_id == user.id)
        ).scalar_one()
    assert version == 2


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
    _save(super_token, [(member.id, account_pb2.YearRecap(year=2026)) for member in (volunteer, user)])

    assert _get_year_recap(volunteer_token).year == 2026
    with expect_rpc_error(grpc.StatusCode.UNAVAILABLE, "Your year in review isn't available right now."):
        _get_year_recap(token)
