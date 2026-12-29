from datetime import timedelta
from typing import Any

import grpc
import pytest
from google.protobuf import empty_pb2
from sqlalchemy import delete, func, select, update

from couchers.db import session_scope
from couchers.helpers.user_status import set_user_status
from couchers.jobs.handlers import DatabaseInconsistencyError, check_database_consistency
from couchers.models import AccountDeletionToken, User, UserStatus, UserStatusHistory
from couchers.proto import account_pb2, admin_pb2, auth_pb2
from tests.fixtures.db import generate_user
from tests.fixtures.sessions import account_session, auth_api_session, real_admin_session


def get_periods(user_id: int) -> list[UserStatusHistory]:
    with session_scope() as session:
        periods = (
            session.execute(
                select(UserStatusHistory).where(UserStatusHistory.user_id == user_id).order_by(UserStatusHistory.id)
            )
            .scalars()
            .all()
        )
        session.expunge_all()
        return list(periods)


def self_delete(user_id: int, token: str) -> None:
    with account_session(token) as account:
        account.DeleteAccount(account_pb2.DeleteAccountReq(confirm=True))
    with session_scope() as session:
        delete_token = session.execute(
            select(AccountDeletionToken.token).where(AccountDeletionToken.user_id == user_id)
        ).scalar_one()
    with auth_api_session() as (auth_api, _):
        auth_api.ConfirmDeleteAccount(auth_pb2.ConfirmDeleteAccountReq(token=delete_token))


def test_repeated_bans_and_unbans_make_one_period(db):
    super_user, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.BanUser(admin_pb2.BanUserReq(user=user.username, admin_note="spam"))
        [first_ban] = get_periods(user.id)
        api.BanUser(admin_pb2.BanUserReq(user=user.username, admin_note="spam again"))
        with session_scope() as session:
            banned_at = session.execute(select(User.banned_at).where(User.id == user.id)).scalar_one()
        assert banned_at
        api.UnbanUser(admin_pb2.UnbanUserReq(user=user.username, admin_note="appeal accepted"))
        [first_unbanned] = get_periods(user.id)
        api.UnbanUser(admin_pb2.UnbanUserReq(user=user.username, admin_note="unban again"))

    [period] = get_periods(user.id)
    assert period.status == UserStatus.banned
    assert period.started_by_user_id == super_user.id
    assert period.started_comment == "spam"
    assert period.time_started == first_ban.time_started == banned_at
    assert period.time_ended and period.time_ended == first_unbanned.time_ended
    assert period.ended_by_user_id == super_user.id
    assert period.ended_comment == "appeal accepted"


def test_overlapping_periods(db):
    super_user, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.BanUser(admin_pb2.BanUserReq(user=user.username, admin_note="ban"))
        api.ShadowUser(admin_pb2.ShadowUserReq(user=user.username, admin_note="shadow"))
        api.UnbanUser(admin_pb2.UnbanUserReq(user=user.username, admin_note="unban"))
        api.BanUser(admin_pb2.BanUserReq(user=user.username, admin_note="ban again"))

    periods = get_periods(user.id)
    assert [(p.status, p.started_comment, p.ended_comment) for p in periods] == [
        (UserStatus.banned, "ban", "unban"),
        (UserStatus.shadowed, "shadow", None),
        (UserStatus.banned, "ban again", None),
    ]
    assert periods[1].time_ended is None
    assert periods[2].time_ended is None


def test_admin_delete_and_recover(db):
    super_user, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.DeleteUser(admin_pb2.DeleteUserReq(user=user.username))
        api.RecoverDeletedUser(admin_pb2.RecoverDeletedUserReq(user=user.username))

    [period] = get_periods(user.id)
    assert period.status == UserStatus.deleted
    assert period.started_by_user_id == super_user.id
    assert period.ended_by_user_id == super_user.id
    assert period.time_ended


def test_self_delete_and_recover(db):
    user, token = generate_user()

    self_delete(user.id, token)

    with session_scope() as session:
        deleted_at, undelete_token = session.execute(
            select(User.deleted_at, User.undelete_token).where(User.id == user.id)
        ).one()

    [period] = get_periods(user.id)
    assert period.status == UserStatus.deleted
    assert period.time_started == deleted_at
    assert period.started_by_user_id == user.id
    assert period.started_comment == "[System: User deleted account]"
    assert period.time_ended is None

    with auth_api_session() as (auth_api, _):
        auth_api.RecoverAccount(auth_pb2.RecoverAccountReq(token=undelete_token))

    [period] = get_periods(user.id)
    assert period.time_ended
    assert period.ended_by_user_id == user.id
    assert period.ended_comment == "[System: User recovered account]"


def test_lifting_nothing_records_nothing(db):
    _, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.UnbanUser(admin_pb2.UnbanUserReq(user=user.username, admin_note="note"))
        api.UnshadowUser(admin_pb2.UnshadowUserReq(user=user.username, admin_note="note"))
        api.RecoverDeletedUser(admin_pb2.RecoverDeletedUserReq(user=user.username))

    assert get_periods(user.id) == []


def test_other_statuses_are_left_alone(db):
    _, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()
    with session_scope() as session:
        session.execute(update(User).where(User.id == user.id).values(shadowed_at=func.now()))

    with real_admin_session(super_token) as api:
        api.BanUser(admin_pb2.BanUserReq(user=user.username, admin_note="ban"))

    assert [p.status for p in get_periods(user.id)] == [UserStatus.banned]


def test_out_of_step_status_is_refused(db):
    _, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()
    with session_scope() as session:
        session.execute(update(User).where(User.id == user.id).values(banned_at=func.now()))

    with real_admin_session(super_token) as api:
        with pytest.raises(grpc.RpcError):
            api.UnbanUser(admin_pb2.UnbanUserReq(user=user.username, admin_note="unban"))

    with session_scope() as session:
        assert session.execute(select(User.banned_at).where(User.id == user.id)).scalar_one()
    assert get_periods(user.id) == []


@pytest.mark.parametrize("status", list(UserStatus))
def test_consistency_check_compares_users_with_periods(db, status: UserStatus):
    user, _ = generate_user()
    column = f"{status.name}_at"

    def set_status(active: bool) -> None:
        with session_scope() as session:
            db_user = session.execute(select(User).where(User.id == user.id)).scalar_one()
            set_user_status(session, db_user, status, active, by_user_id=user.id)

    def set_column(value: Any) -> None:
        with session_scope() as session:
            session.execute(update(User).where(User.id == user.id).values({column: value}))

    def assert_inconsistent() -> None:
        with pytest.raises(DatabaseInconsistencyError, match=f"Users whose {status.name} status"):
            check_database_consistency(empty_pb2.Empty())

    for active in [True, False, True]:
        set_status(active)
        check_database_consistency(empty_pb2.Empty())

    set_column(getattr(User, column) + timedelta(seconds=1))
    assert_inconsistent()

    set_column(None)
    assert_inconsistent()

    with session_scope() as session:
        session.execute(delete(UserStatusHistory).where(UserStatusHistory.user_id == user.id))
    check_database_consistency(empty_pb2.Empty())

    set_column(func.now())
    assert_inconsistent()
