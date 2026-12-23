import json
from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch

import grpc
import pytest
from google.protobuf import wrappers_pb2
from google.protobuf.duration_pb2 import Duration
from sqlalchemy import select, update
from sqlalchemy.sql import func

from couchers.db import session_scope
from couchers.models import (
    AccountDeletionToken,
    ContentReport,
    EventOccurrence,
    FriendRelationship,
    FriendStatus,
    HostRequest,
    ModerationObjectType,
    ModerationState,
    ModerationUserList,
    ModerationVisibility,
    NonvisibleUserAccess,
    NonvisibleUserAccessType,
    NonvisibleUserState,
    PhotoGalleryItem,
    Reference,
    Upload,
    User,
    UserActivity,
    UserSession,
)
from couchers.proto import (
    account_pb2,
    admin_pb2,
    auth_pb2,
)
from couchers.utils import Timestamp_from_datetime, date_to_api, not_none, now, parse_date, to_aware_datetime
from tests.fixtures.api import blocking as blocking_api
from tests.fixtures.api import events as events_api
from tests.fixtures.api import references as references_api
from tests.fixtures.api import reporting as reporting_api
from tests.fixtures.api import requests as requests_api
from tests.fixtures.db import (
    add_users_to_new_moderation_list,
    backdate_conversations,
    generate_user,
    make_friends,
)
from tests.fixtures.misc import EmailCollector, Moderator, PushCollector
from tests.fixtures.rpc_errors import expect_rpc_error
from tests.fixtures.sessions import (
    account_session,
    auth_api_session,
    real_admin_session,
)
from tests.test_communities import create_community
from tests.test_references import create_host_reference


def test_access_by_normal_user(db):
    normal_user, normal_token = generate_user()

    with real_admin_session(normal_token) as api:
        # all requests to the admin servicer should break when done by a non-super_user
        with expect_rpc_error(grpc.StatusCode.PERMISSION_DENIED):
            api.GetUserDetails(
                admin_pb2.GetUserDetailsReq(
                    user=str(normal_user.id),
                )
            )


def test_GetNonvisibleUserAccessLog(db):
    super_user, super_token = generate_user(is_superuser=True)
    target, _ = generate_user(username="target")
    viewer, _ = generate_user(username="viewer")

    with session_scope() as session:
        session.add(
            NonvisibleUserAccess(
                access_type=NonvisibleUserAccessType.login_attempt,
                target_user_id=target.id,
                target_state=NonvisibleUserState.banned,
                actor_user_id=target.id,
                ip_address="1.2.3.4",
                sofa="device-cookie",
            )
        )
        session.add(
            NonvisibleUserAccess(
                access_type=NonvisibleUserAccessType.ghost_served,
                target_user_id=target.id,
                target_state=NonvisibleUserState.banned,
                actor_user_id=viewer.id,
            )
        )
        session.add(
            NonvisibleUserAccess(
                access_type=NonvisibleUserAccessType.ghost_served,
                target_user_id=target.id,
                target_state=NonvisibleUserState.banned,
                actor_user_id=None,
            )
        )

    with real_admin_session(super_token) as api:
        res = api.GetNonvisibleUserAccessLog(admin_pb2.GetNonvisibleUserAccessLogReq(user="target"))

    assert len(res.entries) == 3
    for entry in res.entries:
        assert entry.target_user_id == target.id
        assert entry.target_state == admin_pb2.NONVISIBLE_USER_STATE_BANNED

    login = [e for e in res.entries if e.access_type == admin_pb2.NONVISIBLE_USER_ACCESS_TYPE_LOGIN_ATTEMPT]
    views = [e for e in res.entries if e.access_type == admin_pb2.NONVISIBLE_USER_ACCESS_TYPE_GHOST_SERVED]
    assert len(login) == 1
    assert len(views) == 2

    assert login[0].actor_user_id.value == target.id
    assert login[0].actor_username == "target"
    assert login[0].ip_address == "1.2.3.4"
    assert login[0].sofa == "device-cookie"

    logged_in_view = [e for e in views if e.actor_username == "viewer"]
    logged_out_view = [e for e in views if not e.actor_username]
    assert len(logged_in_view) == 1
    assert logged_in_view[0].actor_user_id.value == viewer.id
    assert len(logged_out_view) == 1
    assert not logged_out_view[0].HasField("actor_user_id")


def test_GetUser(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()

    with real_admin_session(super_token) as api:
        res = api.GetUser(admin_pb2.GetUserReq(user=str(normal_user.id)))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username

    with real_admin_session(super_token) as api:
        res = api.BanUser(admin_pb2.BanUserReq(user=normal_user.username, admin_note="Testing banning"))

    with real_admin_session(super_token) as api:
        res = api.GetUser(admin_pb2.GetUserReq(user=str(normal_user.id)))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username


def test_GetUserDetails(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()

    with real_admin_session(super_token) as api:
        res = api.GetUserDetails(admin_pb2.GetUserDetailsReq(user=str(normal_user.id)))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.gender == normal_user.gender
    assert parse_date(res.birthdate) == normal_user.birthdate
    assert not res.banned
    assert not res.deleted

    with real_admin_session(super_token) as api:
        res = api.GetUserDetails(admin_pb2.GetUserDetailsReq(user=normal_user.username))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.gender == normal_user.gender
    assert parse_date(res.birthdate) == normal_user.birthdate
    assert not res.banned
    assert not res.deleted

    with real_admin_session(super_token) as api:
        res = api.GetUserDetails(admin_pb2.GetUserDetailsReq(user=normal_user.email))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.gender == normal_user.gender
    assert parse_date(res.birthdate) == normal_user.birthdate
    assert not res.banned
    assert not res.deleted


def test_ChangeUserGender(db, email_collector: EmailCollector, push_collector: PushCollector):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()

    with real_admin_session(super_token) as api:
        res = api.ChangeUserGender(admin_pb2.ChangeUserGenderReq(user=normal_user.username, gender="Machine"))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.gender == "Machine"
    assert parse_date(res.birthdate) == normal_user.birthdate
    assert not res.banned
    assert not res.deleted

    email = email_collector.pop_for_recipient(normal_user.email, last=True)
    assert email.subject == "[TEST] Your gender was changed"
    assert email.recipient == normal_user.email
    assert "Machine" in email.plain
    assert "Machine" in email.html

    push = push_collector.pop_for_user(normal_user.id, last=True)
    assert push.content.title == "Gender changed"
    assert push.content.body == "An admin changed your gender to Machine."


def test_ChangeUserBirthdate(db, email_collector: EmailCollector, push_collector: PushCollector):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user(birthdate=date(year=2000, month=1, day=1))

    with real_admin_session(super_token) as api:
        res = api.GetUserDetails(admin_pb2.GetUserDetailsReq(user=normal_user.username))
        assert parse_date(res.birthdate) == date(year=2000, month=1, day=1)

        res = api.ChangeUserBirthdate(
            admin_pb2.ChangeUserBirthdateReq(user=normal_user.username, birthdate="1990-05-25")
        )

    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.birthdate == "1990-05-25"
    assert res.gender == normal_user.gender
    assert not res.banned
    assert not res.deleted

    email = email_collector.pop_for_recipient(normal_user.email, last=True)
    assert email.subject == "[TEST] Your date of birth was changed"
    assert email.recipient == normal_user.email
    assert "1990" in email.plain
    assert "1990" in email.html

    push = push_collector.pop_for_user(normal_user.id, last=True)
    assert push.content.title == "Birthdate changed"
    assert push.content.body == "An admin changed your date of birth to 25 May 1990."


def test_BanUser(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()
    admin_note = "A good reason"

    with real_admin_session(super_token) as api:
        res = api.BanUser(admin_pb2.BanUserReq(user=normal_user.username, admin_note=admin_note))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.gender == normal_user.gender
    assert parse_date(res.birthdate) == normal_user.birthdate
    assert res.banned
    assert not res.deleted
    assert len(res.admin_actions) == 1
    assert res.admin_actions[0].action_type == "ban"
    assert res.admin_actions[0].level == admin_pb2.ADMIN_ACTION_LEVEL_HIGH
    assert res.admin_actions[0].note == admin_note
    assert res.admin_actions[0].admin_user_id == super_user.id
    assert res.admin_actions[0].admin_username == super_user.username


def test_UnbanUser(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()
    admin_note = "A good reason"

    with real_admin_session(super_token) as api:
        res = api.UnbanUser(admin_pb2.UnbanUserReq(user=normal_user.username, admin_note=admin_note))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.gender == normal_user.gender
    assert parse_date(res.birthdate) == normal_user.birthdate
    assert not res.banned
    assert not res.deleted
    assert len(res.admin_actions) == 1
    assert res.admin_actions[0].action_type == "unban"
    assert res.admin_actions[0].level == admin_pb2.ADMIN_ACTION_LEVEL_HIGH


def test_ShadowUser(db):
    moderator = Moderator()
    super_user, super_token = generate_user(is_superuser=True)
    surfer, surfer_token = generate_user()
    host, _ = generate_user()
    admin_note = "Spammer"

    # Create a host request from `surfer` and approve its moderation state to VISIBLE so we can verify the cascade
    host_request_id = requests_api.create_host_request(token=surfer_token, host_user_id=host.id, approve_by=moderator)

    with real_admin_session(super_token) as api:
        res = api.ShadowUser(admin_pb2.ShadowUserReq(user=surfer.username, admin_note=admin_note))
    assert res.user_id == surfer.id
    assert res.shadowed
    assert not res.banned
    assert not res.deleted
    assert len(res.admin_actions) == 1
    assert res.admin_actions[0].action_type == "shadow"
    assert res.admin_actions[0].level == admin_pb2.ADMIN_ACTION_LEVEL_HIGH
    assert res.admin_actions[0].note == admin_note

    # The previously-visible host request is now shadowed
    with session_scope() as session:
        state = session.execute(
            select(ModerationState)
            .where(ModerationState.object_type == ModerationObjectType.host_request)
            .where(ModerationState.object_id == host_request_id)
        ).scalar_one()
        assert state.visibility == ModerationVisibility.shadowed


def test_UnshadowUser(db):
    moderator = Moderator()
    super_user, super_token = generate_user(is_superuser=True)
    surfer, surfer_token = generate_user()
    host, _ = generate_user()

    shadow_cascade_request_id = requests_api.create_host_request(token=surfer_token, host_user_id=host.id)
    backdate_conversations()
    admin_hidden_request_id = requests_api.create_host_request(token=surfer_token, host_user_id=host.id)

    moderator.hide_host_request(admin_hidden_request_id)
    with session_scope() as session:
        session.execute(select(User).where(User.id == surfer.id)).scalar_one().shadowed_at = now()

    with real_admin_session(super_token) as api:
        res = api.UnshadowUser(admin_pb2.UnshadowUserReq(user=surfer.username, admin_note="rehabilitated"))
    assert not res.shadowed
    assert len(res.admin_actions) == 1
    assert res.admin_actions[0].action_type == "unshadow"
    assert res.admin_actions[0].level == admin_pb2.ADMIN_ACTION_LEVEL_HIGH

    with session_scope() as session:
        assert (
            session.execute(
                select(ModerationState)
                .where(ModerationState.object_type == ModerationObjectType.host_request)
                .where(ModerationState.object_id == shadow_cascade_request_id)
            )
            .scalar_one()
            .visibility
            == ModerationVisibility.visible
        )
        assert (
            session.execute(
                select(ModerationState)
                .where(ModerationState.object_type == ModerationObjectType.host_request)
                .where(ModerationState.object_id == admin_hidden_request_id)
            )
            .scalar_one()
            .visibility
            == ModerationVisibility.hidden
        )


def test_SetModerationAutoApproveDeadline(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        res = api.GetUserDetails(admin_pb2.GetUserDetailsReq(user=normal_user.username))
        assert not res.HasField("moderation_auto_approve_seconds")

        res = api.SetModerationAutoApproveDeadline(
            admin_pb2.SetModerationAutoApproveDeadlineReq(
                user=normal_user.username, auto_approve_seconds=wrappers_pb2.Int64Value(value=0)
            )
        )
        assert res.moderation_auto_approve_seconds.value == 0

        res = api.SetModerationAutoApproveDeadline(
            admin_pb2.SetModerationAutoApproveDeadlineReq(
                user=normal_user.username, auto_approve_seconds=wrappers_pb2.Int64Value(value=48 * 3600)
            )
        )
        assert res.moderation_auto_approve_seconds.value == 48 * 3600

        res = api.SetModerationAutoApproveDeadline(
            admin_pb2.SetModerationAutoApproveDeadlineReq(user=normal_user.username)
        )
        assert not res.HasField("moderation_auto_approve_seconds")

        for seconds in [-1, 48 * 3600 + 1, 2**63 - 1]:
            with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
                api.SetModerationAutoApproveDeadline(
                    admin_pb2.SetModerationAutoApproveDeadlineReq(
                        user=normal_user.username, auto_approve_seconds=wrappers_pb2.Int64Value(value=seconds)
                    )
                )

    assert [(a.action_type, a.note) for a in res.admin_actions] == [
        ("set_moderation_auto_approve_deadline", "Changed from default to never"),
        ("set_moderation_auto_approve_deadline", "Changed from never to 172800 seconds"),
        ("set_moderation_auto_approve_deadline", "Changed from 172800 seconds to default"),
    ]


def test_ShadowUser_blank_note(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
            api.ShadowUser(admin_pb2.ShadowUserReq(user=normal_user.username, admin_note="  \t  "))


def test_AddAdminNote(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()
    admin_note1 = "User reported strange behavior"
    admin_note2 = "Insert private information here"

    with real_admin_session(super_token) as api:
        res = api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=normal_user.username, admin_note=admin_note1))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.gender == normal_user.gender
    assert parse_date(res.birthdate) == normal_user.birthdate
    assert not res.banned
    assert not res.deleted
    assert len(res.admin_actions) == 1
    assert res.admin_actions[0].action_type == "note"
    assert res.admin_actions[0].level == admin_pb2.ADMIN_ACTION_LEVEL_NORMAL
    assert res.admin_actions[0].note == admin_note1

    with real_admin_session(super_token) as api:
        res = api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=normal_user.username, admin_note=admin_note2))
    assert len(res.admin_actions) == 2
    assert res.admin_actions[0].note == admin_note1
    assert res.admin_actions[1].note == admin_note2


def test_AddAdminNote_blank(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()
    empty_admin_note = "  \t  \n "

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Provide exactly one of admin_note or data."):
            api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=normal_user.username, admin_note=empty_admin_note))


def test_AddAdminNote_data(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()
    payload = '{"kind": "flag", "score": 0.87, "reasons": ["spam", "burst"]}'

    with real_admin_session(super_token) as api:
        res = api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=normal_user.username, data=payload))
    assert len(res.admin_actions) == 1
    assert res.admin_actions[0].action_type == "note"
    assert res.admin_actions[0].note == ""
    assert json.loads(res.admin_actions[0].data) == {"kind": "flag", "score": 0.87, "reasons": ["spam", "burst"]}


def test_AddAdminNote_both_note_and_data(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Provide exactly one of admin_note or data."):
            api.AddAdminNote(
                admin_pb2.AddAdminNoteReq(user=normal_user.username, admin_note="note text", data='{"x": 1}')
            )


def test_AddAdminNote_neither(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Provide exactly one of admin_note or data."):
            api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=normal_user.username))


def test_AddAdminNote_invalid_json(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "The admin note data must be valid JSON."):
            api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=normal_user.username, data="{not valid json"))


def test_admin_content_reports(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, token = generate_user()
    bad_user1, _ = generate_user()
    bad_user2, _ = generate_user()

    reporting_api.report(
        token=token,
        reason="spam",
        description="r1",
        content_ref="comment/123",
        author_user=bad_user1.username,
        user_agent="n/a",
        page="https://couchers.org/comment/123",
    )
    reporting_api.report(
        token=token,
        reason="spam",
        description="r2",
        content_ref="comment/124",
        author_user=bad_user2.username,
        user_agent="n/a",
        page="https://couchers.org/comment/124",
    )
    reporting_api.report(
        token=token,
        reason="something else",
        description="r3",
        content_ref="page/321",
        author_user=bad_user1.username,
        user_agent="n/a",
        page="https://couchers.org/page/321",
    )

    with session_scope() as session:
        id_by_description: dict[str, int] = dict(
            session.execute(select(ContentReport.description, ContentReport.id)).all()
        )

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Content report not found."):
            api.GetContentReport(admin_pb2.GetContentReportReq(content_report_id=-1))

        res = api.GetContentReport(admin_pb2.GetContentReportReq(content_report_id=id_by_description["r2"]))
        rep = res.content_report
        assert rep.content_report_id == id_by_description["r2"]
        assert rep.reporting_user_id == normal_user.id
        assert rep.author_user_id == bad_user2.id
        assert rep.reason == "spam"
        assert rep.description == "r2"
        assert rep.content_ref == "comment/124"
        assert rep.user_agent == "n/a"
        assert rep.page == "https://couchers.org/comment/124"

        res = api.GetContentReportsForAuthor(admin_pb2.GetContentReportsForAuthorReq(user=bad_user1.username))
        assert res.content_reports[0].content_report_id == id_by_description["r3"]
        assert res.content_reports[1].content_report_id == id_by_description["r1"]


def test_DeleteUser(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()

    with real_admin_session(super_token) as api:
        res = api.DeleteUser(admin_pb2.DeleteUserReq(user=normal_user.username))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.gender == normal_user.gender
    assert parse_date(res.birthdate) == normal_user.birthdate
    assert not res.banned
    assert res.deleted

    with real_admin_session(super_token) as api:
        res = api.RecoverDeletedUser(admin_pb2.RecoverDeletedUserReq(user=normal_user.username))
    assert res.user_id == normal_user.id
    assert res.username == normal_user.username
    assert res.email == normal_user.email
    assert res.gender == normal_user.gender
    assert parse_date(res.birthdate) == normal_user.birthdate
    assert not res.banned
    assert not res.deleted


def test_RecoverDeletedUser_after_user_initiated_deletion(db, push_collector: PushCollector):
    """
    When a user deletes their account through the normal flow (ConfirmDeleteAccount),
    undelete_token and undelete_until are set. The admin RecoverDeletedUser must clear
    these fields to satisfy the undelete_nullity database constraint.
    """
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()
    user_id = normal_user.id

    # User initiates account deletion
    with account_session(normal_token) as account:
        account.DeleteAccount(account_pb2.DeleteAccountReq(confirm=True))

    # Get the deletion confirmation token
    with session_scope() as session:
        deletion_token = session.execute(select(AccountDeletionToken)).scalar_one().token

    # User confirms account deletion (this sets undelete_token and undelete_until)
    with auth_api_session() as (auth_api, metadata_interceptor):
        auth_api.ConfirmDeleteAccount(auth_pb2.ConfirmDeleteAccountReq(token=deletion_token))

    # Verify the user is deleted and has undelete fields set
    with session_scope() as session:
        user = session.execute(select(User).where(User.id == user_id)).scalar_one()
        assert user.deleted_at is not None
        assert user.undelete_token is not None
        assert user.undelete_until is not None

    # Admin recovers the user
    with real_admin_session(super_token) as api:
        res = api.RecoverDeletedUser(admin_pb2.RecoverDeletedUserReq(user=normal_user.username))
    assert res.user_id == user_id
    assert not res.deleted

    # Verify undelete fields are cleared
    with session_scope() as session:
        user = session.execute(select(User).where(User.id == user_id)).scalar_one()
        assert user.deleted_at is None
        assert user.undelete_token is None
        assert user.undelete_until is None


def test_RecoverDeletedUser_email_reused(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with session_scope() as session:
        session.execute(update(User).where(User.id == normal_user.id).values(deleted_at=func.now()))

    new_user, _ = generate_user(email=normal_user.email)

    with real_admin_session(super_token) as api:
        with expect_rpc_error(
            grpc.StatusCode.FAILED_PRECONDITION,
            "That email address is used by more than one user, look them up by username or ID instead.",
        ):
            api.GetUserDetails(admin_pb2.GetUserDetailsReq(user=normal_user.email))

        with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
            api.RecoverDeletedUser(admin_pb2.RecoverDeletedUserReq(user=normal_user.username))


def test_SearchUsers_exact_email(db):
    super_user, super_token = generate_user(is_superuser=True)
    deleted_user, _ = generate_user(email="first_last@couchers.org.invalid", delete_user=True)
    live_user, _ = generate_user(email="first_last@couchers.org.invalid")
    wildcard_match, _ = generate_user(email="firstxlast@couchers.org.invalid")

    with real_admin_session(super_token) as api:
        res = api.SearchUsers(admin_pb2.SearchUsersReq(email="first_last@couchers.org.invalid"))
        assert {u.user_id for u in res.users} == {deleted_user.id, live_user.id, wildcard_match.id}

        res = api.SearchUsers(admin_pb2.SearchUsersReq(exact_email="First_Last@couchers.org.invalid"))
        assert {u.user_id for u in res.users} == {deleted_user.id, live_user.id}


def test_CreateApiKey(db, email_collector: EmailCollector, push_collector: PushCollector):
    with session_scope() as session:
        super_user, super_token = generate_user(is_superuser=True)
        normal_user, normal_token = generate_user()

        assert (
            session.execute(
                select(func.count())
                .select_from(UserSession)
                .where(UserSession.is_api_key == True)
                .where(UserSession.user_id == normal_user.id)
            ).scalar_one()
            == 0
        )

    with real_admin_session(super_token) as api:
        res = api.CreateApiKey(admin_pb2.CreateApiKeyReq(user=normal_user.username))

    email = email_collector.pop_for_recipient(normal_user.email, last=True)
    assert email.subject == "[TEST] Your API key for Couchers.org"

    with session_scope() as session:
        token = session.execute(
            select(UserSession.token)
            .where(UserSession.is_valid)
            .where(UserSession.is_api_key == True)
            .where(UserSession.user_id == normal_user.id)
        ).scalar_one()

        assert token in email.plain
        assert token in email.html

    assert email.recipient == normal_user.email
    assert "api key" in email.subject.lower()
    unique_string = "We've issued you with the following API key:"
    assert unique_string in email.plain
    assert unique_string in email.html
    assert "support@couchers.org" in email.plain
    assert "support@couchers.org" in email.html

    push = push_collector.pop_for_user(normal_user.id, last=True)
    assert push.content.title == "API key created"
    assert push.content.body == "Details were sent to you via email."


def test_CreateApiKey_allowed_methods_and_duration(db):
    super_user, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()
    get_user = "/org.couchers.api.core.API/GetUser"
    ping = "/org.couchers.api.core.API/Ping"

    with real_admin_session(super_token) as api:
        for method in ["/org.couchers.api.core.API/*", "/org.couchers.api.core.API/Nonexistent", "GetUser", ""]:
            with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, f'There is no API method called "{method}".'):
                api.CreateApiKey(admin_pb2.CreateApiKeyReq(user=user.username, allowed_methods=[get_user, method]))
        assert not api.ListApiKeys(admin_pb2.ListApiKeysReq(user=user.username)).api_keys

        api.CreateApiKey(
            admin_pb2.CreateApiKeyReq(
                user=user.username, allowed_methods=[ping, get_user, ping], duration=Duration(seconds=7 * 24 * 60 * 60)
            )
        )
        (key,) = api.ListApiKeys(admin_pb2.ListApiKeysReq(user=user.username)).api_keys
        assert key.allowed_methods == [get_user, ping]
        assert to_aware_datetime(key.expiry) - to_aware_datetime(key.created) == timedelta(days=7)


def test_ListApiKeys_and_RevokeApiKey(db):
    super_user, super_token = generate_user(is_superuser=True)
    user, token = generate_user()
    other_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.CreateApiKey(admin_pb2.CreateApiKeyReq(user=user.username))
        api.CreateApiKey(
            admin_pb2.CreateApiKeyReq(user=user.username, allowed_methods=["/org.couchers.api.core.API/Ping"])
        )
        api.CreateApiKey(admin_pb2.CreateApiKeyReq(user=other_user.username))

        # newest first, and without the user's login session
        restricted, unrestricted = api.ListApiKeys(admin_pb2.ListApiKeysReq(user=user.username)).api_keys
        assert restricted.allowed_methods == ["/org.couchers.api.core.API/Ping"]
        assert not unrestricted.allowed_methods
        assert restricted.last_used == restricted.created
        assert to_aware_datetime(unrestricted.expiry) - to_aware_datetime(unrestricted.created) == timedelta(days=365)

        with session_scope() as session:
            api_keys = (
                session.execute(
                    select(UserSession.token)
                    .where(UserSession.user_id == user.id)
                    .where(UserSession.is_api_key)
                    .order_by(UserSession.created.desc())
                )
                .scalars()
                .all()
            )
        assert [restricted.key_prefix, unrestricted.key_prefix] == [api_key[:4] for api_key in api_keys]

        # only the exact prefix matches
        for key_prefix in ["", restricted.key_prefix[:3], api_keys[0], "%", "_" * 4]:
            with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "API key not found."):
                api.RevokeApiKey(admin_pb2.RevokeApiKeyReq(user=user.username, key_prefix=key_prefix))

        # the key belongs to someone else
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "API key not found."):
            api.RevokeApiKey(admin_pb2.RevokeApiKeyReq(user=other_user.username, key_prefix=restricted.key_prefix))

        # login sessions can't be revoked through this
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "API key not found."):
            api.RevokeApiKey(admin_pb2.RevokeApiKeyReq(user=user.username, key_prefix=token[:4]))

        api.RevokeApiKey(admin_pb2.RevokeApiKeyReq(user=user.username, key_prefix=restricted.key_prefix))
        assert api.ListApiKeys(admin_pb2.ListApiKeysReq(user=user.username)).api_keys == [unrestricted]
        assert len(api.ListApiKeys(admin_pb2.ListApiKeysReq(user=other_user.username)).api_keys) == 1

        with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "API key not found."):
            api.RevokeApiKey(admin_pb2.RevokeApiKeyReq(user=user.username, key_prefix=restricted.key_prefix))

    with session_scope() as session:
        valid_tokens = session.execute(
            select(UserSession.token).where(UserSession.user_id == user.id).where(UserSession.is_valid)
        ).scalars()
        assert len(list(valid_tokens)) == 2


def test_GetChats(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()

    with real_admin_session(super_token) as api:
        res = api.GetChats(admin_pb2.GetChatsReq(user=normal_user.username))
    assert res.user.user_id == normal_user.id
    assert res.user.username == normal_user.username
    assert res.user.name == normal_user.name
    # New user should have no chats
    assert len(res.host_requests) == 0
    assert len(res.group_chats) == 0


def test_badges(db, email_collector: EmailCollector, push_collector: PushCollector):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()

    with real_admin_session(super_token) as api:
        # can add a badge
        assert "swagster" not in api.GetUserDetails(admin_pb2.GetUserDetailsReq(user=normal_user.username)).badges
        res = api.AddBadge(admin_pb2.AddBadgeReq(user=normal_user.username, badge_id="swagster"))
        assert "swagster" in res.badges

        # badge emails are disabled by default
        assert email_collector.count_for_recipient(normal_user.email) == 0

        push = push_collector.pop_for_user(normal_user.id, last=True)
        assert push.content.title == "New profile badge: Swagster"
        assert push.content.body == "The Swagster badge was added to your profile."

        # can't add/edit special tags
        with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, "Admins cannot edit that badge."):
            api.AddBadge(admin_pb2.AddBadgeReq(user=normal_user.username, badge_id="founder"))

        # double add badge
        with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, "The user already has that badge."):
            api.AddBadge(admin_pb2.AddBadgeReq(user=normal_user.username, badge_id="swagster"))

        # can remove badge
        assert "swagster" in api.GetUserDetails(admin_pb2.GetUserDetailsReq(user=normal_user.username)).badges
        res = api.RemoveBadge(admin_pb2.RemoveBadgeReq(user=normal_user.username, badge_id="swagster"))
        assert "swagster" not in res.badges

        # badge emails are disabled by default
        assert email_collector.count_for_recipient(normal_user.email) == 0

        push = push_collector.pop_for_user(normal_user.id, last=True)
        assert push.content.title == "Profile badge removed"
        assert push.content.body == "The Swagster badge was removed from your profile."

        # not found on user
        with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, "The user does not have that badge."):
            api.RemoveBadge(admin_pb2.RemoveBadgeReq(user=normal_user.username, badge_id="swagster"))

        # not found in general
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Badge not found."):
            api.AddBadge(admin_pb2.AddBadgeReq(user=normal_user.username, badge_id="nonexistentbadge"))


def test_DeleteEvent(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()

    with session_scope() as session:
        create_community(session, 0, 2, "Community", [normal_user], [], None)

    res = events_api.create_event(token=normal_token)
    event_id = res.event_id
    assert not res.is_deleted

    with session_scope() as session:
        with real_admin_session(super_token) as api:
            api.DeleteEvent(
                admin_pb2.DeleteEventReq(
                    event_id=event_id,
                )
            )
            occurrence = session.get_one(EventOccurrence, ident=event_id)
            assert occurrence.is_deleted


def test_ListUserIds(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()

    with real_admin_session(super_token) as api:
        res = api.ListUserIds(
            admin_pb2.ListUserIdsReq(
                start_time=Timestamp_from_datetime(datetime(2000, 1, 1, tzinfo=UTC)),
                end_time=Timestamp_from_datetime(now()),
            )
        )
        assert len(res.user_ids) == 2
        assert sorted(res.user_ids) == sorted([super_user.id, normal_user.id])

    with real_admin_session(super_token) as api:
        res = api.ListUserIds(
            admin_pb2.ListUserIdsReq(start_time=Timestamp_from_datetime(now()), end_time=Timestamp_from_datetime(now()))
        )
        assert res.user_ids == []


def test_EditReferenceText(db):
    super_user, super_token = generate_user(is_superuser=True)
    test_new_text = "New Text"

    from_user, from_token = generate_user()
    to_user, to_token = generate_user()
    make_friends(from_user, to_user)

    with session_scope() as session:
        reference = references_api.write_friend_reference(token=from_token, to_user_id=to_user.id, text="Old Text")

        with real_admin_session(super_token) as admin_api:
            admin_api.EditReferenceText(
                admin_pb2.EditReferenceTextReq(reference_id=reference.reference_id, new_text=test_new_text)
            )

        session.expire_all()

        modified_reference = session.execute(
            select(Reference).where(Reference.id == reference.reference_id)
        ).scalar_one()
        assert modified_reference.text == test_new_text


def test_DeleteReference_deprecated(db):
    """DeleteReference is deprecated; admins should hide via UMS instead."""
    super_user, super_token = generate_user(is_superuser=True)

    from_user, from_token = generate_user()
    to_user, to_token = generate_user()
    make_friends(from_user, to_user)

    reference = references_api.write_friend_reference(token=from_token, to_user_id=to_user.id)

    with real_admin_session(super_token) as admin_api:
        with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
            admin_api.DeleteReference(admin_pb2.DeleteReferenceReq(reference_id=reference.reference_id))


def test_GetUserReferences(db):
    super_user, super_token = generate_user(is_superuser=True)

    user1, user1_token = generate_user()
    user2, user2_token = generate_user()
    user3, user3_token = generate_user()
    make_friends(user1, user2)
    make_friends(user1, user3)
    make_friends(user2, user3)

    # user1 writes reference about user2
    ref1 = references_api.write_friend_reference(
        token=user1_token,
        to_user_id=user2.id,
        text="Reference from user1 to user2",
        was_appropriate=True,
        rating=1,
    )

    # user2 writes reference about user1
    ref2 = references_api.write_friend_reference(
        token=user2_token,
        to_user_id=user1.id,
        text="Reference from user2 to user1",
        private_text="Private note",
        was_appropriate=True,
        rating=0.8,
    )

    # user3 writes reference about user1
    ref3 = references_api.write_friend_reference(
        token=user3_token,
        to_user_id=user1.id,
        text="Reference from user3 to user1",
        was_appropriate=False,
        rating=0.5,
    )

    # Test GetUserReferences for user1 (admin view shows everything regardless of UMS state).
    with real_admin_session(super_token) as admin_api:
        res = admin_api.GetUserReferences(admin_pb2.GetUserReferencesReq(user=user1.username))

        # user1 wrote 1 reference
        assert len(res.references_from) == 1
        assert res.references_from[0].reference_id == ref1.reference_id
        assert res.references_from[0].from_user_id == user1.id
        assert res.references_from[0].to_user_id == user2.id
        assert res.references_from[0].from_user.user_id == user1.id
        assert res.references_from[0].from_user.username == user1.username
        assert res.references_from[0].to_user.user_id == user2.id
        assert res.references_from[0].to_user.username == user2.username
        assert res.references_from[0].reference_type == "friend"
        assert res.references_from[0].text == "Reference from user1 to user2"
        # freshly written content starts out shadowed
        assert res.references_from[0].moderation_visibility == "shadowed"
        assert res.references_from[0].host_request_id == 0
        assert res.references_from[0].hosting_city == ""
        assert res.references_from[0].from_date == ""
        assert res.references_from[0].to_date == ""
        assert res.references_from[0].status == ""

        # user1 received 2 references
        assert len(res.references_to) == 2
        # Ordered by id descending, so ref3 comes first
        assert res.references_to[0].reference_id == ref3.reference_id
        assert res.references_to[0].was_appropriate is False

        assert res.references_to[1].reference_id == ref2.reference_id
        assert res.references_to[1].private_text == "Private note"
        assert res.references_to[1].rating == 0.8


def test_GetUserReferences_host_request(db):
    super_user, super_token = generate_user(is_superuser=True)

    surfer_user, _ = generate_user()
    host_user, _ = generate_user()

    with session_scope() as session:
        surfed_ref_id, host_request_id = create_host_reference(session, surfer_user.id, host_user.id, timedelta(days=2))
        hosted_ref_id, _ = create_host_reference(
            session, host_user.id, surfer_user.id, timedelta(days=2), host_request_id=host_request_id
        )
        host_request = session.execute(
            select(HostRequest).where(HostRequest.conversation_id == host_request_id)
        ).scalar_one()
        from_date = date_to_api(host_request.from_date)
        to_date = date_to_api(host_request.to_date)

    with real_admin_session(super_token) as admin_api:
        res = admin_api.GetUserReferences(admin_pb2.GetUserReferencesReq(user=surfer_user.username))

    assert len(res.references_from) == 1
    surfed_ref = res.references_from[0]
    assert surfed_ref.reference_id == surfed_ref_id
    assert surfed_ref.reference_type == "surfed"
    assert surfed_ref.from_user.user_id == surfer_user.id
    assert surfed_ref.from_user.username == surfer_user.username
    assert surfed_ref.to_user.user_id == host_user.id
    assert surfed_ref.to_user.username == host_user.username
    assert surfed_ref.moderation_visibility == "visible"
    assert surfed_ref.host_request_id == host_request_id
    assert surfed_ref.hosting_city == "Test City"
    assert surfed_ref.from_date == from_date
    assert surfed_ref.to_date == to_date
    assert surfed_ref.status == "confirmed"

    assert len(res.references_to) == 1
    hosted_ref = res.references_to[0]
    assert hosted_ref.reference_id == hosted_ref_id
    assert hosted_ref.reference_type == "hosted"
    assert hosted_ref.from_user.user_id == host_user.id
    assert hosted_ref.to_user.user_id == surfer_user.id
    assert hosted_ref.host_request_id == host_request_id
    assert hosted_ref.hosting_city == "Test City"
    assert hosted_ref.from_date == from_date
    assert hosted_ref.to_date == to_date
    assert hosted_ref.status == "confirmed"


def test_GetUserReferences_not_found(db):
    super_user, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as admin_api:
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
            admin_api.GetUserReferences(admin_pb2.GetUserReferencesReq(user="nonexistent"))


def test_GetFriendRequests(db):
    super_user, super_token = generate_user(is_superuser=True)

    user1, _ = generate_user()
    user2, _ = generate_user()
    user3, _ = generate_user()
    user4, _ = generate_user()

    # Create a mix of friend requests directly so we control the state
    def _add_friend_request(from_user_id, to_user_id, status, visibility, time_responded=None):
        with session_scope() as session:
            mod_state = ModerationState(
                object_type=ModerationObjectType.friend_request,
                object_id=0,
                visibility=visibility,
            )
            session.add(mod_state)
            session.flush()
            rel = FriendRelationship(
                from_user_id=from_user_id,
                to_user_id=to_user_id,
                status=status,
                moderation_state_id=mod_state.id,
                time_responded=time_responded,
            )
            session.add(rel)
            session.flush()
            mod_state.object_id = rel.id

    # user1 -> user2: pending, shadowed
    _add_friend_request(user1.id, user2.id, FriendStatus.pending, ModerationVisibility.shadowed)
    # user1 -> user3: accepted, visible
    _add_friend_request(user1.id, user3.id, FriendStatus.accepted, ModerationVisibility.visible, time_responded=now())
    # user4 -> user1: rejected, visible
    _add_friend_request(user4.id, user1.id, FriendStatus.rejected, ModerationVisibility.visible, time_responded=now())

    with real_admin_session(super_token) as admin_api:
        res = admin_api.GetFriendRequests(admin_pb2.GetFriendRequestsReq(user=user1.username))

    # user1 sent two: to user2 (pending) and to user3 (accepted), ordered by id desc
    assert len(res.sent) == 2
    assert res.sent[0].from_user.user_id == user1.id
    assert res.sent[0].to_user.user_id == user3.id
    assert res.sent[0].status == "accepted"
    assert res.sent[0].HasField("time_responded")
    assert res.sent[0].moderation_visibility == "visible"

    assert res.sent[1].from_user.user_id == user1.id
    assert res.sent[1].to_user.user_id == user2.id
    assert res.sent[1].status == "pending"
    assert not res.sent[1].HasField("time_responded")
    assert res.sent[1].moderation_visibility == "shadowed"

    # user1 received one: from user4 (rejected)
    assert len(res.received) == 1
    assert res.received[0].from_user.user_id == user4.id
    assert res.received[0].to_user.user_id == user1.id
    assert res.received[0].status == "rejected"


def test_GetFriendRequests_not_found(db):
    super_user, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as admin_api:
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
            admin_api.GetFriendRequests(admin_pb2.GetFriendRequestsReq(user="nonexistent"))


def test_GetUserBlocks(db):
    super_user, super_token = generate_user(is_superuser=True)

    user1, token1 = generate_user()
    user2, _ = generate_user()
    user3, token3 = generate_user()
    user4, token4 = generate_user()

    blocking_api.block_user(token=token1, username=user2.username)
    blocking_api.block_user(token=token3, username=user1.username)
    blocking_api.unblock_user(token=token3, username=user1.username)
    blocking_api.block_user(token=token3, username=user1.username)
    blocking_api.block_user(token=token4, username=user1.username)

    with real_admin_session(super_token) as admin_api:
        res = admin_api.GetUserBlocks(admin_pb2.GetUserBlocksReq(user=user1.username))

    assert len(res.blocked_users) == 1
    assert res.blocked_users[0].user.user_id == user2.id
    assert res.blocked_users[0].user.username == user2.username
    assert res.blocked_users[0].HasField("time_blocked")
    assert not res.blocked_users[0].HasField("time_unblocked")

    # most recently blocked first, with lifted blocks kept
    assert [block.user.user_id for block in res.blocking_users] == [user4.id, user3.id, user3.id]
    assert [block.HasField("time_unblocked") for block in res.blocking_users] == [False, False, True]

    with real_admin_session(super_token) as admin_api:
        res = admin_api.GetUserBlocks(admin_pb2.GetUserBlocksReq(user=user2.username))

    assert len(res.blocked_users) == 0
    assert [block.user.user_id for block in res.blocking_users] == [user1.id]


def test_GetUserBlocks_not_found(db):
    super_user, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as admin_api:
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
            admin_api.GetUserBlocks(admin_pb2.GetUserBlocksReq(user="nonexistent"))


def test_AddUsersToModerationUserList(db):
    super_user, super_token = generate_user(is_superuser=True)
    user1, _ = generate_user()
    user2, _ = generate_user()
    user3, _ = generate_user()
    user4, _ = generate_user()
    user5, _ = generate_user()
    moderation_list_id = add_users_to_new_moderation_list([user1])

    with session_scope() as session:
        with real_admin_session(super_token) as api:
            # Test adding users to a non-existent moderation list (should raise an error)
            with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Moderation user list not found."):
                api.AddUsersToModerationUserList(
                    admin_pb2.AddUsersToModerationUserListReq(users=[user2.username], moderation_list_id=999),
                )

            # Test with non-existent user (should raise an error)
            with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that user."):
                api.AddUsersToModerationUserList(
                    admin_pb2.AddUsersToModerationUserListReq(users=[user1.username, "nonexistent"]),
                )

            # Test successful creation of new moderation list (no moderation_list_id provided)
            res = api.AddUsersToModerationUserList(
                admin_pb2.AddUsersToModerationUserListReq(users=[user1.username, user2.username, user3.username]),
            )
            assert res.moderation_list_id > 0
            with session_scope() as session:
                moderation_user_list = session.get(ModerationUserList, res.moderation_list_id)
                assert moderation_user_list is not None
                assert len(moderation_user_list.users) == 3
                assert {user1.id, user2.id, user3.id}.issubset({user.id for user in moderation_user_list.users})

            # Test list endpoint returns same moderation list with same members not repeated
            listRes = api.ListModerationUserLists(admin_pb2.ListModerationUserListsReq(user=user2.username))
            assert len(listRes.moderation_lists) == 1
            assert listRes.moderation_lists[0].moderation_list_id == res.moderation_list_id
            assert len(listRes.moderation_lists[0].members) == 3
            assert {user1.id, user2.id, user3.id}.issubset({m.user_id for m in listRes.moderation_lists[0].members})

            # Test user can be in multiple moderation lists
            listRes3 = api.ListModerationUserLists(admin_pb2.ListModerationUserListsReq(user=user1.username))
            assert len(listRes3.moderation_lists) == 2

            # Test adding users to an existing moderation list
            res2 = api.AddUsersToModerationUserList(
                admin_pb2.AddUsersToModerationUserListReq(
                    users=[user4.username, user5.username], moderation_list_id=moderation_list_id
                ),
            )
            assert res2.moderation_list_id == moderation_list_id
            with session_scope() as session:
                moderation_user_list = session.get_one(ModerationUserList, moderation_list_id)
                assert len(moderation_user_list.users) == 3
                assert {user1.id, user4.id, user5.id}.issubset({user.id for user in moderation_user_list.users})

            # Test list user moderation lists endpoint returns the right moderation list
            listRes2 = api.ListModerationUserLists(admin_pb2.ListModerationUserListsReq(user=user5.username))
            assert len(listRes2.moderation_lists) == 1
            assert listRes2.moderation_lists[0].moderation_list_id == moderation_list_id
            assert len(listRes2.moderation_lists[0].members) == 3
            assert {user1.id, user4.id, user5.id}.issubset({m.user_id for m in listRes2.moderation_lists[0].members})


def test_RemoveUserFromModerationUserList(db):
    super_user, super_token = generate_user(is_superuser=True)
    user1, _ = generate_user()
    user2, _ = generate_user()
    user3, _ = generate_user()
    moderation_list_id = add_users_to_new_moderation_list([user1, user2])

    with real_admin_session(super_token) as api:
        # Test with non-existent user (should raise error)
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that user."):
            api.RemoveUserFromModerationUserList(admin_pb2.RemoveUserFromModerationUserListReq(user="nonexistent"))

        # Test without providing moderation list id (should raise error)
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing moderation user list id."):
            api.RemoveUserFromModerationUserList(admin_pb2.RemoveUserFromModerationUserListReq(user=user2.username))

        # Test removing user that's not in the provided moderation list (should raise error)
        with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, "User is not in the moderation user list."):
            api.RemoveUserFromModerationUserList(
                admin_pb2.RemoveUserFromModerationUserListReq(
                    user=user3.username, moderation_list_id=moderation_list_id
                )
            )

        # Test successful removal
        api.RemoveUserFromModerationUserList(
            admin_pb2.RemoveUserFromModerationUserListReq(user=user1.username, moderation_list_id=moderation_list_id)
        )
        with session_scope() as session:
            moderation_user_list = session.get_one(ModerationUserList, moderation_list_id)
            assert user1.id not in {user.id for user in moderation_user_list.users}
            assert user2.id in {user.id for user in moderation_user_list.users}

            # Test list user moderation lists endpoint returns right number of moderation lists
            listRes = api.ListModerationUserLists(admin_pb2.ListModerationUserListsReq(user=user1.username))
            assert len(listRes.moderation_lists) == 0
            listRes2 = api.ListModerationUserLists(admin_pb2.ListModerationUserListsReq(user=user2.username))
            assert len(listRes2.moderation_lists) == 1

        # Test removing all users from moderation list should also delete the moderation list
        api.RemoveUserFromModerationUserList(
            admin_pb2.RemoveUserFromModerationUserListReq(user=user2.username, moderation_list_id=moderation_list_id)
        )
        with session_scope() as session:
            assert session.get(ModerationUserList, moderation_list_id) is None


def test_admin_delete_account_url(db, email_collector: EmailCollector, push_collector: PushCollector):
    super_user, super_token = generate_user(is_superuser=True)

    user, token = generate_user()
    user_id = user.id

    with real_admin_session(super_token) as admin_api:
        url = admin_api.CreateAccountDeletionLink(
            admin_pb2.CreateAccountDeletionLinkReq(user=user.username)
        ).account_deletion_confirm_url

    assert push_collector.count_for_user(user_id) == 0

    with session_scope() as session:
        token_o = session.execute(select(AccountDeletionToken)).scalar_one()
        token = token_o.token
        assert token_o.user.id == user_id
        assert url == f"http://localhost:3000/delete-account?token={token}"

    with auth_api_session() as (auth_api, metadata_interceptor):
        auth_api.ConfirmDeleteAccount(
            auth_pb2.ConfirmDeleteAccountReq(
                token=token,
            )
        )

    push = push_collector.pop_for_user(user_id, last=True)
    assert push.content.title == "Account deleted"
    assert push.content.body == "You can restore it within 7 days using the link we emailed you."
    email_collector.pop_for_recipient(user.email, last=True)


def test_AccessStats(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user()

    # Insert UserActivity rows: a couple inside the default 90-day window, one well
    # outside it, and one with NULL ip_address / user_agent. The INET column is
    # returned by psycopg3 as an IPv4Address/IPv6Address object, which used to
    # crash the proto string assignment.
    in_window_1 = now() - timedelta(days=1)
    in_window_2 = now() - timedelta(days=10)
    out_of_window = now() - timedelta(days=200)
    with session_scope() as session:
        session.add(
            UserActivity(
                user_id=normal_user.id, period=in_window_1, ip_address="1.2.3.4", user_agent="ua-a", api_calls=5
            )
        )
        session.add(
            UserActivity(
                user_id=normal_user.id, period=in_window_2, ip_address="2001:db8::1", user_agent="ua-b", api_calls=3
            )
        )
        session.add(
            UserActivity(
                user_id=normal_user.id, period=out_of_window, ip_address="9.9.9.9", user_agent="ua-old", api_calls=99
            )
        )
        session.add(UserActivity(user_id=normal_user.id, period=in_window_1, api_calls=1))

    with real_admin_session(super_token) as api:
        res = api.AccessStats(admin_pb2.AccessStatsReq(user=normal_user.username))

    by_ip = {s.ip_address: s for s in res.stats}
    assert "1.2.3.4" in by_ip
    assert by_ip["1.2.3.4"].api_call_count == 5
    assert by_ip["1.2.3.4"].user_agent == "ua-a"
    assert "2001:db8::1" in by_ip
    assert by_ip["2001:db8::1"].api_call_count == 3
    # NULL ip_address row produces an empty-string ip_address in the proto
    assert "" in by_ip
    assert by_ip[""].api_call_count == 1
    # out-of-window row is excluded by the 90-day default
    assert "9.9.9.9" not in by_ip

    # explicit end_time should bound the upper end of the window (regression: was >=)
    with real_admin_session(super_token) as api:
        res = api.AccessStats(
            admin_pb2.AccessStatsReq(
                user=normal_user.username,
                start_time=Timestamp_from_datetime(now() - timedelta(days=5)),
                end_time=Timestamp_from_datetime(now()),
            )
        )
    ips = {s.ip_address for s in res.stats}
    assert ips == {"1.2.3.4", ""}


def test_SetLastDonated(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, normal_token = generate_user(last_donated=None)

    with real_admin_session(super_token) as api:
        # user starts with no last_donated
        with session_scope() as session:
            user = session.execute(select(User).where(User.id == normal_user.id)).scalar_one()
            assert user.last_donated is None

        # can set last_donated
        donation_time = now() - timedelta(days=30)
        res = api.SetLastDonated(
            admin_pb2.SetLastDonatedReq(
                user=normal_user.username,
                last_donated=Timestamp_from_datetime(donation_time),
            )
        )

        with session_scope() as session:
            user = session.execute(select(User).where(User.id == normal_user.id)).scalar_one()
            assert user.last_donated is not None
            # check timestamp is close (within a second)
            assert abs((user.last_donated - donation_time).total_seconds()) < 1

        # can clear last_donated by not setting the field
        res = api.SetLastDonated(admin_pb2.SetLastDonatedReq(user=normal_user.username))

        with session_scope() as session:
            user = session.execute(select(User).where(User.id == normal_user.id)).scalar_one()
            assert user.last_donated is None

        # user not found
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that user."):
            api.SetLastDonated(admin_pb2.SetLastDonatedReq(user="nonexistent"))


def test_admin_actions_level(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        # Default level is NORMAL
        res = api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=normal_user.username, admin_note="normal note"))
        assert res.admin_actions[0].level == admin_pb2.ADMIN_ACTION_LEVEL_NORMAL

        # Explicitly set to DEBUG
        res = api.AddAdminNote(
            admin_pb2.AddAdminNoteReq(
                user=normal_user.username,
                admin_note="debug note",
                level=admin_pb2.ADMIN_ACTION_LEVEL_DEBUG,
            )
        )
        assert len(res.admin_actions) == 2
        assert res.admin_actions[1].level == admin_pb2.ADMIN_ACTION_LEVEL_DEBUG

        # Explicitly set to HIGH
        res = api.AddAdminNote(
            admin_pb2.AddAdminNoteReq(
                user=normal_user.username,
                admin_note="high note",
                level=admin_pb2.ADMIN_ACTION_LEVEL_HIGH,
            )
        )
        assert len(res.admin_actions) == 3
        assert res.admin_actions[2].level == admin_pb2.ADMIN_ACTION_LEVEL_HIGH

        # Explicitly set to TRACE
        res = api.AddAdminNote(
            admin_pb2.AddAdminNoteReq(
                user=normal_user.username,
                admin_note="trace note",
                level=admin_pb2.ADMIN_ACTION_LEVEL_TRACE,
            )
        )
        assert len(res.admin_actions) == 4
        assert res.admin_actions[3].level == admin_pb2.ADMIN_ACTION_LEVEL_TRACE


def test_admin_actions_on_mutations(db, push_collector: PushCollector):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    original_gender = normal_user.gender
    original_birthdate = normal_user.birthdate

    with real_admin_session(super_token) as api:
        # ChangeUserGender
        res = api.ChangeUserGender(admin_pb2.ChangeUserGenderReq(user=normal_user.username, gender="Machine"))
        assert any(
            a.action_type == "change_gender" and a.note == f"Changed from '{original_gender}' to 'Machine'"
            for a in res.admin_actions
        )

        # ChangeUserBirthdate
        res = api.ChangeUserBirthdate(
            admin_pb2.ChangeUserBirthdateReq(user=normal_user.username, birthdate="1990-01-01")
        )
        assert any(
            a.action_type == "change_birthdate" and a.note == f"Changed from {original_birthdate} to 1990-01-01"
            for a in res.admin_actions
        )

        # SetPassportSexGenderException
        res = api.SetPassportSexGenderException(
            admin_pb2.SetPassportSexGenderExceptionReq(user=normal_user.username, passport_sex_gender_exception=True)
        )
        assert any(
            a.action_type == "set_passport_sex_gender_exception" and a.note == "Changed from False to True"
            for a in res.admin_actions
        )

        # SendModNote with notify
        res = api.SendModNote(
            admin_pb2.SendModNoteReq(
                user=normal_user.username,
                content="Please update your profile",
                internal_id="test1",
                notification=admin_pb2.MOD_NOTE_NOTIFICATION_NOTIFY,
            )
        )
        assert any(
            a.action_type == "send_mod_note" and a.note == "Notify user: Yes\n\nPlease update your profile"
            for a in res.admin_actions
        )

        # SendModNote without notifying
        res = api.SendModNote(
            admin_pb2.SendModNoteReq(
                user=normal_user.username,
                content="Silent note",
                internal_id="test2",
                notification=admin_pb2.MOD_NOTE_NOTIFICATION_NONE,
            )
        )
        assert any(
            a.action_type == "send_mod_note" and a.note == "Notify user: No\n\nSilent note" for a in res.admin_actions
        )

        # SendModNote including the note text in the email
        res = api.SendModNote(
            admin_pb2.SendModNoteReq(
                user=normal_user.username,
                content="Emailed note",
                internal_id="test3",
                notification=admin_pb2.MOD_NOTE_NOTIFICATION_NOTIFY_WITH_CONTENT,
            )
        )
        assert any(
            a.action_type == "send_mod_note" and a.note == "Notify user: Yes, including the note text\n\nEmailed note"
            for a in res.admin_actions
        )

        # DeleteUser
        res = api.DeleteUser(admin_pb2.DeleteUserReq(user=normal_user.username))
        assert any(a.action_type == "delete_user" for a in res.admin_actions)
        assert any(
            a.action_type == "delete_user" and a.level == admin_pb2.ADMIN_ACTION_LEVEL_HIGH for a in res.admin_actions
        )

        # RecoverDeletedUser
        res = api.RecoverDeletedUser(admin_pb2.RecoverDeletedUserReq(user=normal_user.username))
        assert any(a.action_type == "recover_user" for a in res.admin_actions)

        # MarkUserNeedsLocationUpdate
        res = api.MarkUserNeedsLocationUpdate(admin_pb2.MarkUserNeedsLocationUpdateReq(user=normal_user.username))
        assert any(
            a.action_type == "mark_needs_location_update" and a.note == "Marked user as needing location update"
            for a in res.admin_actions
        )

        # SetLastDonated
        res = api.SetLastDonated(
            admin_pb2.SetLastDonatedReq(
                user=normal_user.username,
                last_donated=Timestamp_from_datetime(now()),
            )
        )
        assert any(a.action_type == "set_last_donated" for a in res.admin_actions)


def test_create_admin_tag(db):
    super_user, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as api:
        res = api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="test-tag"))
        assert res.tag == "test-tag"
        assert res.admin_tag_id > 0


def test_create_admin_tag_duplicate(db):
    super_user, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as api:
        api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="test-tag"))
        with expect_rpc_error(grpc.StatusCode.ALREADY_EXISTS, "That admin tag already exists."):
            api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="test-tag"))


def test_create_admin_tag_empty(db):
    super_user, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "The admin tag cannot be empty."):
            api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag=""))

        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "The admin tag cannot be empty."):
            api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="   "))


def test_list_admin_tags(db):
    super_user, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as api:
        # Empty initially
        res = api.ListAdminTags(admin_pb2.ListAdminTagsReq())
        assert len(res.tags) == 0

        # Add some tags
        api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="bravo"))
        api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="alpha"))

        res = api.ListAdminTags(admin_pb2.ListAdminTagsReq())
        assert len(res.tags) == 2
        # Ordered alphabetically
        assert res.tags[0].tag == "alpha"
        assert res.tags[1].tag == "bravo"


def test_add_admin_tag_to_user(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="vip"))

        res = api.AddAdminTagToUser(admin_pb2.AddAdminTagToUserReq(user=normal_user.username, tag="vip"))
        assert "vip" in res.admin_tags
        assert any(a.action_type == "add_tag" and a.tag == "vip" for a in res.admin_actions)


def test_add_admin_tag_to_user_duplicate(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="vip"))
        api.AddAdminTagToUser(admin_pb2.AddAdminTagToUserReq(user=normal_user.username, tag="vip"))

        with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, "The user already has that admin tag."):
            api.AddAdminTagToUser(admin_pb2.AddAdminTagToUserReq(user=normal_user.username, tag="vip"))


def test_add_admin_tag_to_user_tag_not_found(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Admin tag not found."):
            api.AddAdminTagToUser(admin_pb2.AddAdminTagToUserReq(user=normal_user.username, tag="nonexistent"))


def test_remove_admin_tag_from_user(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="vip"))
        api.AddAdminTagToUser(admin_pb2.AddAdminTagToUserReq(user=normal_user.username, tag="vip"))

        res = api.RemoveAdminTagFromUser(admin_pb2.RemoveAdminTagFromUserReq(user=normal_user.username, tag="vip"))
        assert "vip" not in res.admin_tags
        assert any(a.action_type == "remove_tag" and a.tag == "vip" for a in res.admin_actions)


def test_remove_admin_tag_from_user_not_assigned(db):
    super_user, super_token = generate_user(is_superuser=True)
    normal_user, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="vip"))

        with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION, "The user does not have that admin tag."):
            api.RemoveAdminTagFromUser(admin_pb2.RemoveAdminTagFromUserReq(user=normal_user.username, tag="vip"))


def test_search_users_by_admin_tag(db):
    super_user, super_token = generate_user(is_superuser=True)
    user1, _ = generate_user()
    user2, _ = generate_user()
    user3, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="vip"))
        api.CreateAdminTag(admin_pb2.CreateAdminTagReq(tag="flagged"))

        api.AddAdminTagToUser(admin_pb2.AddAdminTagToUserReq(user=user1.username, tag="vip"))
        api.AddAdminTagToUser(admin_pb2.AddAdminTagToUserReq(user=user2.username, tag="vip"))
        api.AddAdminTagToUser(admin_pb2.AddAdminTagToUserReq(user=user2.username, tag="flagged"))

        # Search for users with "vip" tag
        res = api.SearchUsers(admin_pb2.SearchUsersReq(admin_tags=["vip"]))
        user_ids = {u.user_id for u in res.users}
        assert user1.id in user_ids
        assert user2.id in user_ids
        assert user3.id not in user_ids

        # Search for users with both "vip" AND "flagged" tags (AND logic)
        res = api.SearchUsers(admin_pb2.SearchUsersReq(admin_tags=["vip", "flagged"]))
        user_ids = {u.user_id for u in res.users}
        assert user2.id in user_ids
        assert user1.id not in user_ids

        # Search for non-existent tag returns no results
        res = api.SearchUsers(admin_pb2.SearchUsersReq(admin_tags=["nonexistent"]))
        assert len(res.users) == 0


def test_search_users_by_admin_note(db):
    super_user, super_token = generate_user(is_superuser=True)
    user1, _ = generate_user()
    user2, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=user1.username, admin_note="suspicious activity"))
        api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=user2.username, admin_note="normal user"))

        # Search by admin action log content (ilike)
        res = api.SearchUsers(admin_pb2.SearchUsersReq(admin_action_log="%suspicious%"))
        user_ids = {u.user_id for u in res.users}
        assert user1.id in user_ids
        assert user2.id not in user_ids


def test_ListAdminActions_empty(db):
    super_user, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as api:
        res = api.ListAdminActions(admin_pb2.ListAdminActionsReq())
    assert len(res.admin_actions) == 0
    assert res.next_page_token == ""


def test_ListAdminActions_returns_newest_first_with_target_info(db):
    super_user, super_token = generate_user(is_superuser=True)
    user1, _ = generate_user()
    user2, _ = generate_user()

    with real_admin_session(super_token) as api:
        api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=user1.username, admin_note="first note"))
        api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=user2.username, admin_note="second note"))
        api.BanUser(admin_pb2.BanUserReq(user=user1.username, admin_note="ban reason"))

        res = api.ListAdminActions(admin_pb2.ListAdminActionsReq())

    assert len(res.admin_actions) == 3
    # Newest first
    assert res.admin_actions[0].action_type == "ban"
    assert res.admin_actions[0].target_user_id == user1.id
    assert res.admin_actions[0].target_username == user1.username
    assert res.admin_actions[0].admin_user_id == super_user.id
    assert res.admin_actions[0].admin_username == super_user.username
    assert res.admin_actions[1].action_type == "note"
    assert res.admin_actions[1].target_user_id == user2.id
    assert res.admin_actions[2].action_type == "note"
    assert res.admin_actions[2].target_user_id == user1.id


def test_ListAdminActions_filter_by_admin_and_target(db):
    super1, super1_token = generate_user(is_superuser=True)
    super2, super2_token = generate_user(is_superuser=True)
    user1, _ = generate_user()
    user2, _ = generate_user()

    with real_admin_session(super1_token) as api:
        api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=user1.username, admin_note="from super1 to user1"))
        api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=user2.username, admin_note="from super1 to user2"))
    with real_admin_session(super2_token) as api:
        api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=user1.username, admin_note="from super2 to user1"))

    with real_admin_session(super1_token) as api:
        res = api.ListAdminActions(admin_pb2.ListAdminActionsReq(admin_user_id=super1.id))
        assert {a.note for a in res.admin_actions} == {"from super1 to user1", "from super1 to user2"}

        res = api.ListAdminActions(admin_pb2.ListAdminActionsReq(target_user_id=user1.id))
        assert {a.note for a in res.admin_actions} == {"from super1 to user1", "from super2 to user1"}

        res = api.ListAdminActions(admin_pb2.ListAdminActionsReq(admin_user_id=super1.id, target_user_id=user1.id))
        assert [a.note for a in res.admin_actions] == ["from super1 to user1"]


def test_ListAdminActions_pagination(db):
    super_user, super_token = generate_user(is_superuser=True)
    user, _ = generate_user()

    with real_admin_session(super_token) as api:
        for i in range(3):
            api.AddAdminNote(admin_pb2.AddAdminNoteReq(user=user.username, admin_note=f"note {i}"))

        res = api.ListAdminActions(admin_pb2.ListAdminActionsReq(page_size=2))
        assert len(res.admin_actions) == 2
        assert res.next_page_token != ""
        first_page_notes = [a.note for a in res.admin_actions]

        res2 = api.ListAdminActions(admin_pb2.ListAdminActionsReq(page_size=2, page_token=res.next_page_token))
        assert len(res2.admin_actions) == 1
        assert res2.next_page_token == ""

    all_notes = first_page_notes + [a.note for a in res2.admin_actions]
    assert set(all_notes) == {"note 0", "note 1", "note 2"}


def test_ListUserUploads(db):
    super_user, super_token = generate_user(is_superuser=True)
    user, _ = generate_user(complete_profile=False)
    other_user, _ = generate_user()

    with session_scope() as session:
        for i in range(3):
            session.add(
                Upload(
                    key=f"key{i}",
                    filename=f"photo{i}.jpg",
                    creator_user_id=user.id,
                    credit=f"credit {i}" if i == 0 else None,
                )
            )
        session.add(Upload(key="other_key", filename="other.jpg", creator_user_id=other_user.id))

    with real_admin_session(super_token) as api:
        res = api.ListUserUploads(admin_pb2.ListUserUploadsReq(user=user.username))

    assert len(res.uploads) == 3
    assert res.next_page_token == ""
    assert {u.filename for u in res.uploads} == {"photo0.jpg", "photo1.jpg", "photo2.jpg"}

    upload0 = next(u for u in res.uploads if u.key == "key0")
    assert upload0.credit == "credit 0"
    assert upload0.full_url.endswith("/img/full/photo0.jpg")
    assert upload0.thumbnail_url.endswith("/img/thumbnail/photo0.jpg")
    assert upload0.HasField("created")


def test_ListUserUploads_metadata(db):
    super_user, super_token = generate_user(is_superuser=True)
    user, _ = generate_user(complete_profile=False)

    with session_scope() as session:
        session.add(
            Upload(
                key="with_metadata",
                filename="photo.jpg",
                creator_user_id=user.id,
                metadata_exif=b"\x01\x02\x03",
                metadata_parsed={"Image Make": "Canon", "EXIF LensModel": "50mm"},
                original_filename="IMG_1234.HEIC",
                original_format="heif",
                original_size=123456,
                original_width=4032,
                original_height=3024,
            )
        )
        session.add(Upload(key="without_metadata", filename="old.jpg", creator_user_id=user.id))

    with real_admin_session(super_token) as api:
        res = api.ListUserUploads(admin_pb2.ListUserUploadsReq(user=user.username))

    uploads = {u.key: u for u in res.uploads}
    assert uploads["without_metadata"].metadata == admin_pb2.UploadMetadata()

    metadata = uploads["with_metadata"].metadata
    assert json.loads(metadata.parsed_json) == {"Image Make": "Canon", "EXIF LensModel": "50mm"}
    assert metadata.parse_error == ""
    assert metadata.original_filename == "IMG_1234.HEIC"
    assert metadata.original_format == "heif"
    assert metadata.original_size == 123456
    assert metadata.original_width == 4032
    assert metadata.original_height == 3024


def test_ListUserUploads_pagination(db):
    super_user, super_token = generate_user(is_superuser=True)
    user, _ = generate_user(complete_profile=False)

    with session_scope() as session:
        for i in range(3):
            session.add(Upload(key=f"key{i}", filename=f"photo{i}.jpg", creator_user_id=user.id))

    with real_admin_session(super_token) as api:
        res = api.ListUserUploads(admin_pb2.ListUserUploadsReq(user=user.username, page_size=2))
        assert len(res.uploads) == 2
        assert res.next_page_token != ""
        first_page_keys = [u.key for u in res.uploads]

        res2 = api.ListUserUploads(
            admin_pb2.ListUserUploadsReq(user=user.username, page_size=2, page_token=res.next_page_token)
        )
        assert len(res2.uploads) == 1
        assert res2.next_page_token == ""

    all_keys = first_page_keys + [u.key for u in res2.uploads]
    assert set(all_keys) == {"key0", "key1", "key2"}


@pytest.mark.parametrize(
    "gallery_field, first_type, second_type",
    [
        (
            "profile_gallery_id",
            admin_pb2.UPLOAD_USE_TYPE_PROFILE_GALLERY_PHOTO_AVATAR,
            admin_pb2.UPLOAD_USE_TYPE_PROFILE_GALLERY_PHOTO,
        ),
        ("home_gallery_id", admin_pb2.UPLOAD_USE_TYPE_HOME_GALLERY_PHOTO, admin_pb2.UPLOAD_USE_TYPE_HOME_GALLERY_PHOTO),
    ],
)
def test_ListUserUploads_uses(db, gallery_field, first_type, second_type):
    super_user, super_token = generate_user(is_superuser=True)
    user, _ = generate_user(complete_profile=False)
    gallery_id = not_none(getattr(user, gallery_field))

    with session_scope() as session:
        for key in ("first", "second", "unused"):
            session.add(Upload(key=key, filename=f"{key}.jpg", creator_user_id=user.id))
        session.flush()
        session.add(PhotoGalleryItem(gallery_id=gallery_id, upload_key="first", position=1.0))
        session.add(PhotoGalleryItem(gallery_id=gallery_id, upload_key="second", position=2.0))

    with real_admin_session(super_token) as api:
        res = api.ListUserUploads(admin_pb2.ListUserUploadsReq(user=user.username))

    uploads = {u.key: u for u in res.uploads}
    assert list(uploads["unused"].uses) == []
    for key, expected_type in (("first", first_type), ("second", second_type)):
        (use,) = uploads[key].uses
        assert use.type == expected_type
        assert use.is_current
        assert use.user_id == user.id


def test_ListUserUploads_not_found(db):
    super_user, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
            api.ListUserUploads(admin_pb2.ListUserUploadsReq(user="nonexistent"))


# community invite feature tested in test_events.py
# SendBlogPostNotification tested in test_notifications.py
# MarkUserNeedsLocationUpdate tested in test_jail.py


def _ota_manifest(*, version, fingerprint, created_at="2026-05-31T00:00:00.000Z"):
    return {
        "id": f"id-{version}",
        "createdAt": created_at,
        "runtimeVersion": fingerprint,
        "launchAsset": {"key": "bundle", "url": f"https://cdn.testing.invalid/{version}/bundle.hbc"},
        "assets": [],
        "metadata": {},
        "extra": {},
    }


def _ota_signed_multipart(manifest):
    # Mimics the signed multipart body the CDN holds (signature header omitted; we only read the JSON).
    boundary = "COUCHERS_OTA_BOUNDARY"

    def part(name, body, content_type):
        return f'--{boundary}\r\ncontent-disposition: form-data; name="{name}"\r\ncontent-type: {content_type}\r\n\r\n{body}\r\n'

    body = (
        part("manifest", json.dumps(manifest), "application/json; charset=utf-8")
        + part("extensions", "{}", "application/json")
        + f"--{boundary}--\r\n"
    )
    return f"multipart/mixed; boundary={boundary}", body.encode()


def _patch_ota_cdn(manifests):
    # manifests: {version: manifest_dict}. URL is {cdn_root}/{version}/{platform}/manifest.
    def fake(url):
        version = url.split("/")[-3]
        if version not in manifests:
            return "multipart/mixed; boundary=COUCHERS_OTA_BOUNDARY", b""
        return _ota_signed_multipart(manifests[version])

    return patch("couchers.servicers.admin._fetch_signed_manifest", side_effect=fake)


def test_CreateOTAPackage(db):
    super_user, super_token = generate_user(is_superuser=True)

    manifests = {"v1.3.1.aaaa": _ota_manifest(version="v1.3.1.aaaa", fingerprint="ios-fp")}
    with _patch_ota_cdn(manifests), real_admin_session(super_token) as api:
        res = api.CreateOTAPackage(
            admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v1.3.1.aaaa")
        )

    assert res.platform == admin_pb2.OTA_PLATFORM_IOS
    assert res.fingerprint == "ios-fp"
    assert res.version == "v1.3.1.aaaa"
    assert res.manifest_id == "id-v1.3.1.aaaa"
    assert res.banned is False
    assert res.live is True
    assert res.creator_user_id == super_user.id


def test_CreateOTAPackage_invalid(db):
    _, super_token = generate_user(is_superuser=True)

    manifests = {"v-incomplete": {"id": "x"}}  # on the CDN but missing runtimeVersion / createdAt
    with _patch_ota_cdn(manifests), real_admin_session(super_token) as api:
        # missing version
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
            api.CreateOTAPackage(admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS))

        # nothing published at this version
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
            api.CreateOTAPackage(
                admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v-missing")
            )

        # manifest present but missing required fields
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
            api.CreateOTAPackage(
                admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v-incomplete")
            )


def test_CreateOTAPackage_rejects_duplicate_version(db):
    _, super_token = generate_user(is_superuser=True)

    manifests = {"v1.3.1.aaaa": _ota_manifest(version="v1.3.1.aaaa", fingerprint="ios-fp")}
    with _patch_ota_cdn(manifests), real_admin_session(super_token) as api:
        api.CreateOTAPackage(admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v1.3.1.aaaa"))
        with expect_rpc_error(grpc.StatusCode.FAILED_PRECONDITION):
            api.CreateOTAPackage(
                admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v1.3.1.aaaa")
            )


def test_ListOTAPackages(db):
    _, super_token = generate_user(is_superuser=True)

    manifests = {
        "v1.3.1.ios": _ota_manifest(version="v1.3.1.ios", fingerprint="ios-fp", created_at="2026-05-30T00:00:00.000Z"),
        "v1.3.2.ios": _ota_manifest(version="v1.3.2.ios", fingerprint="ios-fp", created_at="2026-05-31T00:00:00.000Z"),
        "v1.3.2.android": _ota_manifest(
            version="v1.3.2.android", fingerprint="android-fp", created_at="2026-06-01T00:00:00.000Z"
        ),
    }
    with _patch_ota_cdn(manifests), real_admin_session(super_token) as api:
        api.CreateOTAPackage(admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v1.3.1.ios"))
        api.CreateOTAPackage(admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v1.3.2.ios"))
        api.CreateOTAPackage(
            admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_ANDROID, version="v1.3.2.android")
        )

        res = api.ListOTAPackages(admin_pb2.ListOTAPackagesReq())
        # newest (by manifest createdAt) first
        assert [p.version for p in res.packages] == ["v1.3.2.android", "v1.3.2.ios", "v1.3.1.ios"]
        # only the newest per (platform, fingerprint) is live
        live = {p.version: p.live for p in res.packages}
        assert live == {"v1.3.2.android": True, "v1.3.2.ios": True, "v1.3.1.ios": False}

        ios = api.ListOTAPackages(admin_pb2.ListOTAPackagesReq(platform=admin_pb2.OTA_PLATFORM_IOS))
        assert [p.version for p in ios.packages] == ["v1.3.2.ios", "v1.3.1.ios"]


def test_BanOTAPackage(db):
    super_user, super_token = generate_user(is_superuser=True)

    manifests = {
        "v1.3.1.good": _ota_manifest(
            version="v1.3.1.good", fingerprint="ios-fp", created_at="2026-05-30T00:00:00.000Z"
        ),
        "v1.3.2.bad": _ota_manifest(version="v1.3.2.bad", fingerprint="ios-fp", created_at="2026-05-31T00:00:00.000Z"),
    }
    with _patch_ota_cdn(manifests), real_admin_session(super_token) as api:
        api.CreateOTAPackage(admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v1.3.1.good"))
        second = api.CreateOTAPackage(
            admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v1.3.2.bad")
        )
        assert second.live is True

        banned = api.BanOTAPackage(
            admin_pb2.BanOTAPackageReq(ota_package_id=second.ota_package_id, reason="bad bundle")
        )
        assert banned.banned is True
        assert banned.banned_reason == "bad bundle"
        assert banned.banned_by_user_id == super_user.id
        assert banned.live is False

        # banning the newest stops new check-ins getting it; the previous one becomes live again
        res = api.ListOTAPackages(admin_pb2.ListOTAPackagesReq(include_banned=True))
        live = {p.version: p.live for p in res.packages}
        assert live == {"v1.3.2.bad": False, "v1.3.1.good": True}

        # banned packages are excluded by default
        non_banned = api.ListOTAPackages(admin_pb2.ListOTAPackagesReq())
        assert [p.version for p in non_banned.packages] == ["v1.3.1.good"]


def test_BanOTAPackage_requires_reason(db):
    _, super_token = generate_user(is_superuser=True)

    manifests = {
        "v1.3.1": _ota_manifest(version="v1.3.1", fingerprint="ios-fp", created_at="2026-05-30T00:00:00.000Z"),
    }
    with _patch_ota_cdn(manifests), real_admin_session(super_token) as api:
        pkg = api.CreateOTAPackage(admin_pb2.CreateOTAPackageReq(platform=admin_pb2.OTA_PLATFORM_IOS, version="v1.3.1"))
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
            api.BanOTAPackage(admin_pb2.BanOTAPackageReq(ota_package_id=pkg.ota_package_id))
        with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT):
            api.BanOTAPackage(admin_pb2.BanOTAPackageReq(ota_package_id=pkg.ota_package_id, reason="   "))


def test_BanOTAPackage_not_found(db):
    _, super_token = generate_user(is_superuser=True)

    with real_admin_session(super_token) as api:
        with expect_rpc_error(grpc.StatusCode.NOT_FOUND):
            api.BanOTAPackage(admin_pb2.BanOTAPackageReq(ota_package_id=123456, reason="never mind"))
