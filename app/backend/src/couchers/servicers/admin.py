import json
import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import grpc
from google.protobuf import empty_pb2
from google.protobuf.json_format import MessageToJson
from google.protobuf.wrappers_pb2 import Int64Value
from sqlalchemy import select, tuple_
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session, aliased, selectinload, undefer
from sqlalchemy.sql import and_, func, or_
from user_agents import parse as user_agents_parse

from couchers import urls
from couchers.constants import MODERATION_AUTO_APPROVE_DEADLINE_MAX_SECONDS
from couchers.context import CouchersContext
from couchers.crypto import urlsafe_secure_token
from couchers.data_export import generate_user_data_export
from couchers.helpers.badges import user_add_badge, user_remove_badge
from couchers.helpers.geoip import geoip_approximate_location, geoip_asn
from couchers.helpers.strong_verification import get_strong_verification_fields
from couchers.helpers.upload_uses import UploadUseType, get_upload_uses_for_keys
from couchers.helpers.user_status import set_user_status
from couchers.jobs.enqueue import queue_job
from couchers.middleware.proto_annotations import get_proto_annotations
from couchers.models import (
    AccountDeletionToken,
    AdminAction,
    AdminActionLevel,
    AdminTag,
    Comment,
    ContentReport,
    Discussion,
    Event,
    EventOccurrence,
    FriendRelationship,
    GroupChat,
    GroupChatSubscription,
    HostRequest,
    LanguageAbility,
    Message,
    ModerationUserList,
    ModerationVisibility,
    ModNote,
    NonvisibleUserAccess,
    NonvisibleUserAccessType,
    NonvisibleUserState,
    OTAPackage,
    OTAPlatform,
    Reference,
    Reply,
    User,
    UserActivity,
    UserAdminTag,
    UserBadge,
    UserBlock,
    UserSession,
    UserStatus,
)
from couchers.models.discussions import (
    CommentVersion,
    ContentChangeType,
    DiscussionVersion,
    ReplyVersion,
)
from couchers.models.notifications import NotificationTopicAction
from couchers.models.uploads import Upload, has_avatar_photo_expression
from couchers.notifications.notify import notify
from couchers.proto import admin_pb2, admin_pb2_grpc, api_pb2, notification_data_pb2
from couchers.proto.internal import jobs_pb2
from couchers.resources import get_badge_dict
from couchers.servicers.account import abort_if_email_reused
from couchers.servicers.api import user_model_to_pb
from couchers.servicers.auth import create_session
from couchers.servicers.bugs import _fetch_signed_manifest, _native_ota_manifest_url
from couchers.servicers.events import generate_event_delete_notifications
from couchers.servicers.moderation import bulk_set_user_content_visibility
from couchers.servicers.threads import unpack_thread_id
from couchers.sql import to_bool, username_or_email_or_id
from couchers.utils import (
    Timestamp_from_datetime,
    date_to_api,
    not_none,
    now,
    parse_date,
    strip_text,
    to_aware_datetime,
)

logger = logging.getLogger(__name__)

MAX_PAGINATION_LENGTH = 250

API_KEY_VISIBLE_PREFIX_LENGTH = 4


adminactionlevel2api = {
    AdminActionLevel.trace: admin_pb2.ADMIN_ACTION_LEVEL_TRACE,
    AdminActionLevel.debug: admin_pb2.ADMIN_ACTION_LEVEL_DEBUG,
    AdminActionLevel.normal: admin_pb2.ADMIN_ACTION_LEVEL_NORMAL,
    AdminActionLevel.high: admin_pb2.ADMIN_ACTION_LEVEL_HIGH,
}

api2adminactionlevel = {
    admin_pb2.ADMIN_ACTION_LEVEL_TRACE: AdminActionLevel.trace,
    admin_pb2.ADMIN_ACTION_LEVEL_DEBUG: AdminActionLevel.debug,
    admin_pb2.ADMIN_ACTION_LEVEL_NORMAL: AdminActionLevel.normal,
    admin_pb2.ADMIN_ACTION_LEVEL_HIGH: AdminActionLevel.high,
}

uploadusetype2api = {
    None: admin_pb2.UPLOAD_USE_TYPE_UNSPECIFIED,
    UploadUseType.profile_gallery_photo: admin_pb2.UPLOAD_USE_TYPE_PROFILE_GALLERY_PHOTO,
    UploadUseType.profile_gallery_photo_avatar: admin_pb2.UPLOAD_USE_TYPE_PROFILE_GALLERY_PHOTO_AVATAR,
    UploadUseType.event: admin_pb2.UPLOAD_USE_TYPE_EVENT,
    UploadUseType.page: admin_pb2.UPLOAD_USE_TYPE_PAGE,
    UploadUseType.event_recurrence: admin_pb2.UPLOAD_USE_TYPE_EVENT_RECURRENCE,
}

otaplatform2api = {
    None: admin_pb2.OTA_PLATFORM_UNSPECIFIED,
    OTAPlatform.ios: admin_pb2.OTA_PLATFORM_IOS,
    OTAPlatform.android: admin_pb2.OTA_PLATFORM_ANDROID,
}

api2otaplatform = {
    admin_pb2.OTA_PLATFORM_UNSPECIFIED: None,
    admin_pb2.OTA_PLATFORM_IOS: OTAPlatform.ios,
    admin_pb2.OTA_PLATFORM_ANDROID: OTAPlatform.android,
}

nonvisibleuseraccesstype2api = {
    None: admin_pb2.NONVISIBLE_USER_ACCESS_TYPE_UNSPECIFIED,
    NonvisibleUserAccessType.login_attempt: admin_pb2.NONVISIBLE_USER_ACCESS_TYPE_LOGIN_ATTEMPT,
    NonvisibleUserAccessType.profile_view: admin_pb2.NONVISIBLE_USER_ACCESS_TYPE_PROFILE_VIEW,
    NonvisibleUserAccessType.ghost_served: admin_pb2.NONVISIBLE_USER_ACCESS_TYPE_GHOST_SERVED,
}

nonvisibleuserstate2api = {
    None: admin_pb2.NONVISIBLE_USER_STATE_UNSPECIFIED,
    NonvisibleUserState.banned: admin_pb2.NONVISIBLE_USER_STATE_BANNED,
    NonvisibleUserState.shadowed: admin_pb2.NONVISIBLE_USER_STATE_SHADOWED,
    NonvisibleUserState.deleted: admin_pb2.NONVISIBLE_USER_STATE_DELETED,
}

# Doubles as the set of accepted values: MOD_NOTE_NOTIFICATION_UNSPECIFIED is rejected.
_MOD_NOTE_NOTIFY_LOG_LABELS = {
    admin_pb2.MOD_NOTE_NOTIFICATION_NONE: "No",
    admin_pb2.MOD_NOTE_NOTIFICATION_NOTIFY: "Yes",
    admin_pb2.MOD_NOTE_NOTIFICATION_NOTIFY_WITH_CONTENT: "Yes, including the note text",
}


def log_admin_action(
    session: Session,
    context: CouchersContext,
    target_user: User,
    action_type: str,
    note: str | None = None,
    data: object | None = None,
    tag: str | None = None,
    level: AdminActionLevel = AdminActionLevel.normal,
) -> AdminAction:
    action = AdminAction(
        admin_user_id=context.user_id,
        target_user_id=target_user.id,
        action_type=action_type,
        level=level,
        note=note,
        data=data,
        tag=tag,
    )
    session.add(action)
    session.flush()
    return action


def _live_ota_package_ids(session: Session) -> set[int]:
    # The live package per (platform, fingerprint) is the newest non-banned one by manifest_created_at,
    # matching what GetNativeUpdateManifest resolves. DISTINCT ON picks the row with the leading ORDER BY
    # value per (platform, fingerprint) group in a single index-friendly query.
    return set(
        session.scalars(
            select(OTAPackage.id)
            .where(OTAPackage.banned_at.is_(None))
            .ext(distinct_on(OTAPackage.platform, OTAPackage.fingerprint))
            .order_by(
                OTAPackage.platform,
                OTAPackage.fingerprint,
                OTAPackage.manifest_created_at.desc(),
                OTAPackage.id.desc(),
            )
        )
    )


def _extract_ota_manifest(body: bytes) -> dict[str, Any] | None:
    # The manifest object is the JSON in the "manifest" part of the signed multipart/mixed body.
    marker = body.find(b'name="manifest"')
    if marker == -1:
        return None
    body_start = body.find(b"\r\n\r\n", marker)
    if body_start == -1:
        return None
    body_end = body.find(b"\r\n--", body_start + 4)
    if body_end == -1:
        return None
    try:
        manifest = json.loads(body[body_start + 4 : body_end])
    except json.JSONDecodeError:
        return None
    return manifest if isinstance(manifest, dict) else None


def _ota_package_to_pb(package: OTAPackage, live_ids: set[int]) -> admin_pb2.OTAPackage:
    return admin_pb2.OTAPackage(
        ota_package_id=package.id,
        created=Timestamp_from_datetime(package.created),
        creator_user_id=package.creator_user_id,
        platform=otaplatform2api[package.platform],
        fingerprint=package.fingerprint,
        version=package.version,
        manifest_created_at=Timestamp_from_datetime(package.manifest_created_at),
        manifest_id=package.manifest_id,
        banned=package.banned_at is not None,
        banned_at=Timestamp_from_datetime(package.banned_at) if package.banned_at else None,
        banned_by_user_id=package.banned_by_user_id or 0,
        banned_reason=package.banned_reason or "",
        live=package.id in live_ids,
    )


def find_user_by_username_or_email_or_id(session: Session, context: CouchersContext, user: str) -> User:
    users = session.execute(select(User).where(username_or_email_or_id(user))).scalars().all()
    if not users:
        context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "user_not_found")
    if len(users) > 1:
        context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:email_used_by_multiple_users")
    return users[0]


def _user_to_details(session: Session, user: User) -> admin_pb2.UserDetails:
    # Query admin actions for this user
    actions = session.execute(
        select(AdminAction, User.username)
        .join(User, AdminAction.admin_user_id == User.id)
        .where(AdminAction.target_user_id == user.id)
        .order_by(AdminAction.created.asc())
    ).all()

    action_pbs = []
    for action, admin_username in actions:
        action_pbs.append(
            admin_pb2.AdminActionLog(
                admin_action_id=action.id,
                created=Timestamp_from_datetime(action.created),
                admin_user_id=action.admin_user_id,
                admin_username=admin_username,
                action_type=action.action_type,
                level=adminactionlevel2api[action.level],
                note=action.note or "",
                data=json.dumps(action.data) if action.data is not None else "",
                tag=action.tag or "",
                target_user_id=action.target_user_id,
                target_username=user.username,
            )
        )

    # Query admin tags
    admin_tags = (
        session.execute(
            select(AdminTag.tag)
            .join(UserAdminTag, UserAdminTag.admin_tag_id == AdminTag.id)
            .where(UserAdminTag.user_id == user.id)
            .order_by(AdminTag.tag)
        )
        .scalars()
        .all()
    )

    last_mod_note_acknowledged = session.execute(
        select(func.max(ModNote.acknowledged)).where(ModNote.user_id == user.id)
    ).scalar()

    return admin_pb2.UserDetails(
        user_id=user.id,
        username=user.username,
        name=user.name,
        email=user.email,
        gender=user.gender,
        birthdate=date_to_api(user.birthdate),
        banned=user.banned_at is not None,
        deleted=user.deleted_at is not None,
        shadowed=user.shadowed_at is not None,
        do_not_email=user.do_not_email,
        badges=[badge.badge_id for badge in user.badges],
        **get_strong_verification_fields(session, user),
        has_passport_sex_gender_exception=user.has_passport_sex_gender_exception,
        pending_mod_notes_count=user.mod_notes.where(ModNote.is_pending).count(),
        acknowledged_mod_notes_count=user.mod_notes.where(~ModNote.is_pending).count(),
        last_mod_note_acknowledged=(
            Timestamp_from_datetime(last_mod_note_acknowledged) if last_mod_note_acknowledged else None
        ),
        admin_actions=action_pbs,
        admin_tags=list(admin_tags),
        mod_score=user.mod_score,
        ui_language_preference=user.ui_language_preference,
        moderation_auto_approve_seconds=(
            Int64Value(value=user.moderation_auto_approve_deadline_seconds)
            if user.moderation_auto_approve_deadline_seconds is not None
            else None
        ),
    )


def _format_auto_approve_deadline(deadline_seconds: int | None) -> str:
    if deadline_seconds is None:
        return "default"
    if deadline_seconds == 0:
        return "never"
    return f"{deadline_seconds} seconds"


def _content_report_to_pb(content_report: ContentReport) -> admin_pb2.ContentReport:
    return admin_pb2.ContentReport(
        content_report_id=content_report.id,
        time=Timestamp_from_datetime(content_report.time),
        reporting_user_id=content_report.reporting_user_id,
        author_user_id=content_report.author_user_id,
        reason=content_report.reason,
        description=content_report.description,
        content_ref=content_report.content_ref,
        user_agent=content_report.user_agent,
        page=content_report.page,
    )


def _upload_metadata_to_pb(upload: Upload) -> admin_pb2.UploadMetadata:
    return admin_pb2.UploadMetadata(
        parsed_json=json.dumps(upload.metadata_parsed, sort_keys=True) if upload.metadata_parsed else None,
        parse_error=upload.metadata_parse_error,
        original_filename=upload.original_filename,
        original_format=upload.original_format,
        original_size=upload.original_size,
        original_width=upload.original_width,
        original_height=upload.original_height,
    )


def _make_chat_user_info_getter(session: Session) -> Callable[[int], admin_pb2.ChatUserInfo]:
    user_info_cache: dict[int, admin_pb2.ChatUserInfo] = {}

    def get_chat_user_info(user_id: int) -> admin_pb2.ChatUserInfo:
        if user_id not in user_info_cache:
            u = session.execute(select(User).where(User.id == user_id)).scalar_one()
            user_info_cache[user_id] = admin_pb2.ChatUserInfo(
                user_id=u.id,
                username=u.username,
                name=u.name,
                birthdate=date_to_api(u.birthdate),
                gender=u.gender,
            )
        return user_info_cache[user_id]

    return get_chat_user_info


def _reference_to_pb(
    reference: Reference, get_chat_user_info: Callable[[int], admin_pb2.ChatUserInfo]
) -> admin_pb2.AdminReference:
    host_request = reference.host_request
    return admin_pb2.AdminReference(
        reference_id=reference.id,
        from_user_id=reference.from_user_id,
        to_user_id=reference.to_user_id,
        from_user=get_chat_user_info(reference.from_user_id),
        to_user=get_chat_user_info(reference.to_user_id),
        reference_type=reference.reference_type.name,
        text=reference.text,
        private_text=reference.private_text or "",
        time=Timestamp_from_datetime(reference.time),
        host_request_id=reference.host_request_id or 0,
        rating=reference.rating,
        was_appropriate=reference.was_appropriate,
        moderation_visibility=not_none(reference.moderation_state.visibility).name,
        hosting_city=host_request.hosting_city if host_request else "",
        from_date=date_to_api(host_request.from_date) if host_request else "",
        to_date=date_to_api(host_request.to_date) if host_request else "",
        status=host_request.status.name if host_request else "",
    )


class Admin(admin_pb2_grpc.AdminServicer):
    def GetUserDetails(
        self, request: admin_pb2.GetUserDetailsReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        return _user_to_details(session, user)

    def GetUser(self, request: admin_pb2.GetUserReq, context: CouchersContext, session: Session) -> api_pb2.User:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        return user_model_to_pb(user, session, context, is_admin_see_ghosts=True)

    def SearchUsers(
        self, request: admin_pb2.SearchUsersReq, context: CouchersContext, session: Session
    ) -> admin_pb2.SearchUsersRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        next_user_id = int(request.page_token) if request.page_token else 0
        statement = select(User)
        if request.username:
            statement = statement.where(User.username.ilike(request.username))
        if request.email:
            statement = statement.where(User.email.ilike(request.email))
        if request.exact_email:
            statement = statement.where(User.email == request.exact_email.lower())
        if request.name:
            statement = statement.where(User.name.ilike(request.name))
        if request.admin_action_log:
            statement = statement.where(
                User.id.in_(select(AdminAction.target_user_id).where(AdminAction.note.ilike(request.admin_action_log)))
            )
        if request.city:
            statement = statement.where(User.city.ilike(request.city))
        if request.min_user_id:
            statement = statement.where(User.id >= request.min_user_id)
        if request.max_user_id:
            statement = statement.where(User.id <= request.max_user_id)
        if request.min_birthdate:
            statement = statement.where(User.birthdate >= parse_date(request.min_birthdate))
        if request.max_birthdate:
            statement = statement.where(User.birthdate <= parse_date(request.max_birthdate))
        if request.genders:
            statement = statement.where(User.gender.in_(request.genders))
        if request.min_joined_date:
            statement = statement.where(User.joined >= parse_date(request.min_joined_date))
        if request.max_joined_date:
            statement = statement.where(User.joined <= parse_date(request.max_joined_date))
        if request.min_last_active_date:
            statement = statement.where(User.last_active >= parse_date(request.min_last_active_date))
        if request.max_last_active_date:
            statement = statement.where(User.last_active <= parse_date(request.max_last_active_date))
        if request.genders:
            statement = statement.where(User.gender.in_(request.genders))
        if request.language_codes:
            statement = statement.join(
                LanguageAbility,
                and_(LanguageAbility.user_id == User.id, LanguageAbility.language_code.in_(request.language_codes)),
            )
        if request.HasField("is_deleted"):
            statement = statement.where((User.deleted_at != None) == request.is_deleted.value)
        if request.HasField("is_banned"):
            statement = statement.where((User.banned_at != None) == request.is_banned.value)
        if request.HasField("is_shadowed"):
            statement = statement.where((User.shadowed_at != None) == request.is_shadowed.value)
        if request.HasField("has_avatar"):
            statement = statement.where(has_avatar_photo_expression(User) == request.has_avatar.value)
        if request.admin_tags:
            for tag_name in request.admin_tags:
                statement = statement.where(
                    User.id.in_(
                        select(UserAdminTag.user_id)
                        .join(AdminTag, UserAdminTag.admin_tag_id == AdminTag.id)
                        .where(AdminTag.tag == tag_name)
                    )
                )
        users = (
            session.execute(
                statement.where(User.id >= next_user_id)
                .order_by(User.id)
                .limit(page_size + 1)
                .options(selectinload(User.badges))
            )
            .scalars()
            .all()
        )
        logger.info(users)
        return admin_pb2.SearchUsersRes(
            users=[_user_to_details(session, user) for user in users[:page_size]],
            next_page_token=str(users[-1].id) if len(users) > page_size else None,
        )

    def ChangeUserGender(
        self, request: admin_pb2.ChangeUserGenderReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        old_gender = user.gender
        user.gender = request.gender
        log_admin_action(
            session, context, user, "change_gender", note=f"Changed from '{old_gender}' to '{request.gender}'"
        )
        session.commit()

        notify(
            session,
            user_id=user.id,
            topic_action=NotificationTopicAction.gender__change,
            key="",
            data=notification_data_pb2.GenderChange(
                gender=request.gender,
            ),
        )

        return _user_to_details(session, user)

    def ChangeUserBirthdate(
        self, request: admin_pb2.ChangeUserBirthdateReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        if not (birthdate := parse_date(request.birthdate)):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_birthdate")

        old_birthdate = user.birthdate
        user.birthdate = birthdate
        log_admin_action(
            session, context, user, "change_birthdate", note=f"Changed from {old_birthdate} to {request.birthdate}"
        )
        session.commit()

        notify(
            session,
            user_id=user.id,
            topic_action=NotificationTopicAction.birthdate__change,
            key="",
            data=notification_data_pb2.BirthdateChange(
                birthdate=request.birthdate,
            ),
        )

        return _user_to_details(session, user)

    def AddBadge(
        self, request: admin_pb2.AddBadgeReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        badge = get_badge_dict().get(request.badge_id)
        if not badge:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "badge_not_found")

        if not badge.admin_editable:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:cannot_edit_badge")

        if badge.id in [b.badge_id for b in user.badges]:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:user_already_has_badge")

        user_add_badge(session, user.id, request.badge_id)
        log_admin_action(session, context, user, "add_badge", note=f"Added badge {request.badge_id}")

        return _user_to_details(session, user)

    def RemoveBadge(
        self, request: admin_pb2.RemoveBadgeReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        badge = get_badge_dict().get(request.badge_id)
        if not badge:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "badge_not_found")

        if not badge.admin_editable:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:cannot_edit_badge")

        user_badge = session.execute(
            select(UserBadge).where(UserBadge.user_id == user.id, UserBadge.badge_id == badge.id)
        ).scalar_one_or_none()
        if not user_badge:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:user_does_not_have_badge")

        user_remove_badge(session, user.id, request.badge_id)
        log_admin_action(session, context, user, "remove_badge", note=f"Removed badge {request.badge_id}")

        return _user_to_details(session, user)

    def SetPassportSexGenderException(
        self, request: admin_pb2.SetPassportSexGenderExceptionReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        old_exception = user.has_passport_sex_gender_exception
        user.has_passport_sex_gender_exception = request.passport_sex_gender_exception
        log_admin_action(
            session,
            context,
            user,
            "set_passport_sex_gender_exception",
            note=f"Changed from {old_exception} to {request.passport_sex_gender_exception}",
        )
        return _user_to_details(session, user)

    def BanUser(
        self, request: admin_pb2.BanUserReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        if not strip_text(request.admin_note):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:note_cant_be_empty")
        log_admin_action(session, context, user, "ban", note=request.admin_note, level=AdminActionLevel.high)
        set_user_status(session, user, UserStatus.banned, True, by_user_id=context.user_id, comment=request.admin_note)
        return _user_to_details(session, user)

    def UnbanUser(
        self, request: admin_pb2.UnbanUserReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        if not strip_text(request.admin_note):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:note_cant_be_empty")
        log_admin_action(session, context, user, "unban", note=request.admin_note, level=AdminActionLevel.high)
        set_user_status(session, user, UserStatus.banned, False, by_user_id=context.user_id, comment=request.admin_note)
        return _user_to_details(session, user)

    def ShadowUser(
        self, request: admin_pb2.ShadowUserReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        if not strip_text(request.admin_note):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:note_cant_be_empty")
        log_admin_action(session, context, user, "shadow", note=request.admin_note, level=AdminActionLevel.high)
        set_user_status(
            session, user, UserStatus.shadowed, True, by_user_id=context.user_id, comment=request.admin_note
        )
        # Bulk-shadow all UMS-governed content authored by this user so existing visible content is hidden too
        bulk_set_user_content_visibility(
            session=session,
            user=user,
            new_visibility=ModerationVisibility.shadowed,
            moderator_user_id=context.user_id,
            reason=f"User {user.id} shadowed: {request.admin_note}",
        )
        return _user_to_details(session, user)

    def UnshadowUser(
        self, request: admin_pb2.UnshadowUserReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        if not strip_text(request.admin_note):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:note_cant_be_empty")
        log_admin_action(session, context, user, "unshadow", note=request.admin_note, level=AdminActionLevel.high)
        set_user_status(
            session, user, UserStatus.shadowed, False, by_user_id=context.user_id, comment=request.admin_note
        )
        # Sweep content shadowed by the cascade back to visible; leave hidden/unlisted content where moderators put it
        bulk_set_user_content_visibility(
            session=session,
            user=user,
            new_visibility=ModerationVisibility.visible,
            moderator_user_id=context.user_id,
            from_visibilities={ModerationVisibility.shadowed},
            reason=f"User {user.id} unshadowed: {request.admin_note}",
        )
        return _user_to_details(session, user)

    def SetModerationAutoApproveDeadline(
        self, request: admin_pb2.SetModerationAutoApproveDeadlineReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        deadline_seconds = None
        if request.HasField("auto_approve_seconds"):
            deadline_seconds = request.auto_approve_seconds.value
            if not 0 <= deadline_seconds <= MODERATION_AUTO_APPROVE_DEADLINE_MAX_SECONDS:
                context.abort_with_error_code(
                    grpc.StatusCode.INVALID_ARGUMENT,
                    "admin:auto_approve_deadline_out_of_range",
                    substitutions={"max_hours": MODERATION_AUTO_APPROVE_DEADLINE_MAX_SECONDS // 3600},
                )
        old_deadline_seconds = user.moderation_auto_approve_deadline_seconds
        user.moderation_auto_approve_deadline_seconds = deadline_seconds
        log_admin_action(
            session,
            context,
            user,
            "set_moderation_auto_approve_deadline",
            note=(
                f"Changed from {_format_auto_approve_deadline(old_deadline_seconds)} "
                f"to {_format_auto_approve_deadline(deadline_seconds)}"
            ),
        )
        return _user_to_details(session, user)

    def AddAdminNote(
        self, request: admin_pb2.AddAdminNoteReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        has_note = bool(strip_text(request.admin_note))
        has_data = bool(strip_text(request.data))
        if has_note == has_data:
            context.abort_with_error_code(
                grpc.StatusCode.INVALID_ARGUMENT, "admin:note_requires_exactly_one_of_note_or_data"
            )
        data = None
        if has_data:
            try:
                data = json.loads(request.data)
            except json.JSONDecodeError:
                context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:note_data_must_be_valid_json")
        level = api2adminactionlevel.get(request.level, AdminActionLevel.normal)
        log_admin_action(
            session,
            context,
            user,
            "note",
            note=request.admin_note if has_note else None,
            data=data,
            level=level,
        )
        return _user_to_details(session, user)

    def GetContentReport(
        self, request: admin_pb2.GetContentReportReq, context: CouchersContext, session: Session
    ) -> admin_pb2.GetContentReportRes:
        content_report = session.execute(
            select(ContentReport).where(ContentReport.id == request.content_report_id)
        ).scalar_one_or_none()
        if not content_report:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:content_report_not_found")
        return admin_pb2.GetContentReportRes(
            content_report=_content_report_to_pb(content_report),
        )

    def GetContentReportsForAuthor(
        self, request: admin_pb2.GetContentReportsForAuthorReq, context: CouchersContext, session: Session
    ) -> admin_pb2.GetContentReportsForAuthorRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        content_reports = (
            session.execute(
                select(ContentReport).where(ContentReport.author_user_id == user.id).order_by(ContentReport.id.desc())
            )
            .scalars()
            .all()
        )
        return admin_pb2.GetContentReportsForAuthorRes(
            content_reports=[_content_report_to_pb(content_report) for content_report in content_reports],
        )

    def SendModNote(
        self, request: admin_pb2.SendModNoteReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        content = strip_text(request.content)
        if request.notification not in _MOD_NOTE_NOTIFY_LOG_LABELS:
            context.abort_with_error_code(
                grpc.StatusCode.INVALID_ARGUMENT, "admin:mod_note_notification_must_be_specified"
            )
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        session.add(
            ModNote(
                user_id=user.id,
                internal_id=request.internal_id,
                creator_user_id=context.user_id,
                note_content=content,
            )
        )
        session.flush()
        log_admin_action(
            session,
            context,
            user,
            "send_mod_note",
            note=f"Notify user: {_MOD_NOTE_NOTIFY_LOG_LABELS[request.notification]}\n\n{content}",
        )

        if request.notification != admin_pb2.MOD_NOTE_NOTIFICATION_NONE:
            notify(
                session,
                user_id=user.id,
                topic_action=NotificationTopicAction.modnote__create,
                key="",
                data=notification_data_pb2.ModNoteCreate(
                    markdown_text=(
                        content if request.notification == admin_pb2.MOD_NOTE_NOTIFICATION_NOTIFY_WITH_CONTENT else ""
                    ),
                ),
            )

        return _user_to_details(session, user)

    def MarkUserNeedsLocationUpdate(
        self, request: admin_pb2.MarkUserNeedsLocationUpdateReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        user.needs_to_update_location = True
        log_admin_action(
            session, context, user, "mark_needs_location_update", note="Marked user as needing location update"
        )
        return _user_to_details(session, user)

    def DeleteUser(
        self, request: admin_pb2.DeleteUserReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        set_user_status(session, user, UserStatus.deleted, True, by_user_id=context.user_id)
        log_admin_action(session, context, user, "delete_user", level=AdminActionLevel.high)
        return _user_to_details(session, user)

    def RecoverDeletedUser(
        self, request: admin_pb2.RecoverDeletedUserReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        abort_if_email_reused(context, session, user)
        user.undelete_token = None
        user.undelete_until = None
        set_user_status(session, user, UserStatus.deleted, False, by_user_id=context.user_id)
        log_admin_action(session, context, user, "recover_user", level=AdminActionLevel.high)
        return _user_to_details(session, user)

    def CreateApiKey(
        self, request: admin_pb2.CreateApiKeyReq, context: CouchersContext, session: Session
    ) -> admin_pb2.CreateApiKeyRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        allowed_methods = sorted(set(request.allowed_methods))
        for method in allowed_methods:
            if not get_proto_annotations().method_exists(method):
                context.abort_with_error_code(
                    grpc.StatusCode.INVALID_ARGUMENT, "admin:api_key_unknown_method", substitutions={"method": method}
                )

        token, expiry = create_session(
            context,
            session,
            user,
            long_lived=True,
            is_api_key=True,
            duration=request.duration.ToTimedelta() or timedelta(days=365),
            set_cookie=False,
            allowed_methods=allowed_methods or None,
        )
        log_admin_action(
            session,
            context,
            user,
            "create_api_key",
            data={
                "key_prefix": token[:API_KEY_VISIBLE_PREFIX_LENGTH],
                "allowed_methods": allowed_methods,
                "expiry": expiry.isoformat(),
            },
        )

        notify(
            session,
            user_id=user.id,
            topic_action=NotificationTopicAction.api_key__create,
            key="",
            data=notification_data_pb2.ApiKeyCreate(
                api_key=token,
                expiry=Timestamp_from_datetime(expiry),
            ),
        )

        return admin_pb2.CreateApiKeyRes()

    def ListApiKeys(
        self, request: admin_pb2.ListApiKeysReq, context: CouchersContext, session: Session
    ) -> admin_pb2.ListApiKeysRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        rows = session.execute(
            select(
                func.left(UserSession.token, API_KEY_VISIBLE_PREFIX_LENGTH),
                UserSession.created,
                UserSession.expiry,
                UserSession.last_used,
                UserSession.allowed_methods,
            )
            .where(UserSession.user_id == user.id)
            .where(UserSession.is_api_key)
            .where(UserSession.is_valid)
            .order_by(UserSession.created.desc())
        ).all()
        return admin_pb2.ListApiKeysRes(
            api_keys=[
                admin_pb2.ApiKey(
                    key_prefix=key_prefix,
                    created=Timestamp_from_datetime(created),
                    expiry=Timestamp_from_datetime(expiry),
                    last_used=Timestamp_from_datetime(last_used),
                    allowed_methods=allowed_methods or [],
                )
                for key_prefix, created, expiry, last_used, allowed_methods in rows
            ]
        )

    def RevokeApiKey(
        self, request: admin_pb2.RevokeApiKeyReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        api_key = session.execute(
            select(UserSession)
            .where(UserSession.user_id == user.id)
            .where(UserSession.is_api_key)
            .where(UserSession.is_valid)
            .where(func.left(UserSession.token, API_KEY_VISIBLE_PREFIX_LENGTH) == request.key_prefix)
        ).scalar_one_or_none()
        if not api_key:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:api_key_not_found")
        api_key.deleted = func.now()
        log_admin_action(session, context, user, "revoke_api_key", data={"key_prefix": request.key_prefix})
        return empty_pb2.Empty()

    def GetChats(
        self, request: admin_pb2.GetChatsReq, context: CouchersContext, session: Session
    ) -> admin_pb2.GetChatsRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        get_chat_user_info = _make_chat_user_info_getter(session)

        def message_to_pb(message: Message) -> admin_pb2.ChatMessage:
            return admin_pb2.ChatMessage(
                message_id=message.id,
                author=get_chat_user_info(message.author_id),
                time=Timestamp_from_datetime(message.time),
                message_type=message.message_type.name,
                text=message.text or "",
                host_request_status_target=(
                    message.host_request_status_target.name if message.host_request_status_target else ""
                ),
                target=get_chat_user_info(message.target_id) if message.target_id else None,
            )

        def get_messages_for_conversation(conversation_id: int) -> list[admin_pb2.ChatMessage]:
            messages = (
                session.execute(
                    select(Message).where(Message.conversation_id == conversation_id).order_by(Message.id.asc())
                )
                .scalars()
                .all()
            )
            return [message_to_pb(msg) for msg in messages]

        def get_host_request_pb(host_request: HostRequest) -> admin_pb2.AdminHostRequest:
            return admin_pb2.AdminHostRequest(
                host_request_id=host_request.conversation_id,
                surfer=get_chat_user_info(host_request.surfer_user_id),
                host=get_chat_user_info(host_request.host_user_id),
                status=host_request.status.name if host_request.status else "",
                from_date=date_to_api(host_request.from_date),
                to_date=date_to_api(host_request.to_date),
                created=Timestamp_from_datetime(host_request.conversation.created),
                messages=get_messages_for_conversation(host_request.conversation_id),
            )

        def get_group_chat_pb(group_chat: GroupChat) -> admin_pb2.AdminGroupChat:
            subs = (
                session.execute(
                    select(GroupChatSubscription)
                    .where(GroupChatSubscription.group_chat_id == group_chat.conversation_id)
                    .order_by(GroupChatSubscription.joined.asc())
                )
                .scalars()
                .all()
            )
            members = [
                admin_pb2.GroupChatMember(
                    user=get_chat_user_info(sub.user_id),
                    joined=Timestamp_from_datetime(sub.joined),
                    left=Timestamp_from_datetime(sub.left) if sub.left else None,
                    role=sub.role.name,
                )
                for sub in subs
            ]
            return admin_pb2.AdminGroupChat(
                group_chat_id=group_chat.conversation_id,
                title=group_chat.title or "",
                is_dm=group_chat.is_dm,
                creator=get_chat_user_info(group_chat.creator_id),
                members=members,
                messages=get_messages_for_conversation(group_chat.conversation_id),
            )

        # Get all host requests for the user
        host_requests = (
            session.execute(
                select(HostRequest)
                .where(or_(HostRequest.recipient_user_id == user.id, HostRequest.initiator_user_id == user.id))
                .order_by(HostRequest.conversation_id.desc())
            )
            .scalars()
            .all()
        )

        # Get all group chats for the user
        group_chat_ids = (
            session.execute(
                select(GroupChatSubscription.group_chat_id)
                .where(GroupChatSubscription.user_id == user.id)
                .order_by(GroupChatSubscription.joined.desc())
            )
            .scalars()
            .all()
        )
        group_chats = (
            session.execute(select(GroupChat).where(GroupChat.conversation_id.in_(group_chat_ids))).scalars().all()
        )

        # Build protobuf objects, then sort by latest message time (most recent first)
        host_request_pbs = [get_host_request_pb(hr) for hr in host_requests]
        host_request_pbs.sort(key=lambda hr: hr.messages[-1].time.seconds if hr.messages else 0, reverse=True)

        group_chat_pbs = [get_group_chat_pb(gc) for gc in group_chats]
        group_chat_pbs.sort(key=lambda gc: gc.messages[-1].time.seconds if gc.messages else 0, reverse=True)

        return admin_pb2.GetChatsRes(
            user=get_chat_user_info(user.id),
            host_requests=host_request_pbs,
            group_chats=group_chat_pbs,
        )

    def DeleteEvent(
        self, request: admin_pb2.DeleteEventReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        res = session.execute(
            select(Event, EventOccurrence)
            .where(EventOccurrence.id == request.event_id)
            .where(EventOccurrence.event_id == Event.id)
            .where(~EventOccurrence.is_deleted)
        ).one_or_none()

        if not res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "event_not_found")

        event, occurrence = res

        occurrence.is_deleted = True

        queue_job(
            session,
            job=generate_event_delete_notifications,
            payload=jobs_pb2.GenerateEventDeleteNotificationsPayload(
                occurrence_id=occurrence.id,
            ),
        )

        return empty_pb2.Empty()

    def ListUserIds(
        self, request: admin_pb2.ListUserIdsReq, context: CouchersContext, session: Session
    ) -> admin_pb2.ListUserIdsRes:
        start_date = to_aware_datetime(request.start_time)
        end_date = to_aware_datetime(request.end_time)

        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)
        next_user_id = int(request.page_token) if request.page_token else 0

        user_ids = (
            session.execute(
                select(User.id)
                .where(or_(User.id <= next_user_id, to_bool(next_user_id == 0)))
                .where(User.joined >= start_date)
                .where(User.joined <= end_date)
                .order_by(User.id.desc())
                .limit(page_size + 1)
            )
            .scalars()
            .all()
        )

        return admin_pb2.ListUserIdsRes(
            user_ids=user_ids[:page_size],
            next_page_token=str(user_ids[-1]) if len(user_ids) > page_size else None,
        )

    def EditReferenceText(
        self, request: admin_pb2.EditReferenceTextReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        reference = session.execute(select(Reference).where(Reference.id == request.reference_id)).scalar_one_or_none()

        if reference is None:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:reference_not_found")

        if not strip_text(request.new_text):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "reference_no_text")

        reference.text = strip_text(request.new_text)
        # Log action against the reference author
        author = session.execute(select(User).where(User.id == reference.from_user_id)).scalar_one()
        log_admin_action(session, context, author, "edit_reference", note=f"Edited reference {reference.id}")
        return empty_pb2.Empty()

    def DeleteReference(
        self, request: admin_pb2.DeleteReferenceReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:deletereference_deprecated_use_ums")

    def GetUserReferences(
        self, request: admin_pb2.GetUserReferencesReq, context: CouchersContext, session: Session
    ) -> admin_pb2.GetUserReferencesRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        get_chat_user_info = _make_chat_user_info_getter(session)

        references_from = (
            session.execute(
                select(Reference)
                .where(Reference.from_user_id == user.id)
                .options(selectinload(Reference.host_request), selectinload(Reference.moderation_state))
                .order_by(Reference.id.desc())
            )
            .scalars()
            .all()
        )

        references_to = (
            session.execute(
                select(Reference)
                .where(Reference.to_user_id == user.id)
                .options(selectinload(Reference.host_request), selectinload(Reference.moderation_state))
                .order_by(Reference.id.desc())
            )
            .scalars()
            .all()
        )

        return admin_pb2.GetUserReferencesRes(
            references_from=[_reference_to_pb(ref, get_chat_user_info) for ref in references_from],
            references_to=[_reference_to_pb(ref, get_chat_user_info) for ref in references_to],
        )

    def GetFriendRequests(
        self, request: admin_pb2.GetFriendRequestsReq, context: CouchersContext, session: Session
    ) -> admin_pb2.GetFriendRequestsRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        get_chat_user_info = _make_chat_user_info_getter(session)

        def friend_request_to_pb(rel: FriendRelationship) -> admin_pb2.AdminFriendRequest:
            return admin_pb2.AdminFriendRequest(
                friend_request_id=rel.id,
                from_user=get_chat_user_info(rel.from_user_id),
                to_user=get_chat_user_info(rel.to_user_id),
                status=rel.status.name,
                time_sent=Timestamp_from_datetime(rel.time_sent),
                time_responded=Timestamp_from_datetime(rel.time_responded) if rel.time_responded else None,
                moderation_visibility=not_none(rel.moderation_state.visibility).name,
            )

        sent = (
            session.execute(
                select(FriendRelationship)
                .where(FriendRelationship.from_user_id == user.id)
                .order_by(FriendRelationship.id.desc())
            )
            .scalars()
            .all()
        )

        received = (
            session.execute(
                select(FriendRelationship)
                .where(FriendRelationship.to_user_id == user.id)
                .order_by(FriendRelationship.id.desc())
            )
            .scalars()
            .all()
        )

        return admin_pb2.GetFriendRequestsRes(
            sent=[friend_request_to_pb(rel) for rel in sent],
            received=[friend_request_to_pb(rel) for rel in received],
        )

    def GetUserBlocks(
        self, request: admin_pb2.GetUserBlocksReq, context: CouchersContext, session: Session
    ) -> admin_pb2.GetUserBlocksRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        def user_block_to_pb(block: UserBlock, other_user: User) -> admin_pb2.AdminUserBlock:
            return admin_pb2.AdminUserBlock(
                user=admin_pb2.ChatUserInfo(
                    user_id=other_user.id,
                    username=other_user.username,
                    name=other_user.name,
                    birthdate=date_to_api(other_user.birthdate),
                    gender=other_user.gender,
                ),
                time_blocked=Timestamp_from_datetime(block.time_blocked),
                time_unblocked=Timestamp_from_datetime(block.time_unblocked) if block.time_unblocked else None,
            )

        blocked_user = aliased(User)
        blocked_users = session.execute(
            select(UserBlock, blocked_user)
            .join(blocked_user, UserBlock.blocked_user_id == blocked_user.id)
            .where(UserBlock.blocking_user_id == user.id)
            .order_by(UserBlock.time_blocked.desc(), UserBlock.id.desc())
        ).all()

        blocking_user = aliased(User)
        blocking_users = session.execute(
            select(UserBlock, blocking_user)
            .join(blocking_user, UserBlock.blocking_user_id == blocking_user.id)
            .where(UserBlock.blocked_user_id == user.id)
            .order_by(UserBlock.time_blocked.desc(), UserBlock.id.desc())
        ).all()

        return admin_pb2.GetUserBlocksRes(
            blocked_users=[user_block_to_pb(block, other_user) for block, other_user in blocked_users],
            blocking_users=[user_block_to_pb(block, other_user) for block, other_user in blocking_users],
        )

    def GetNonvisibleUserAccessLog(
        self, request: admin_pb2.GetNonvisibleUserAccessLogReq, context: CouchersContext, session: Session
    ) -> admin_pb2.GetNonvisibleUserAccessLogRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        actor = aliased(User)
        rows = session.execute(
            select(NonvisibleUserAccess, actor.username)
            .outerjoin(actor, NonvisibleUserAccess.actor_user_id == actor.id)
            .where(NonvisibleUserAccess.target_user_id == user.id)
            .order_by(NonvisibleUserAccess.time.desc())
            .limit(MAX_PAGINATION_LENGTH)
        ).all()

        return admin_pb2.GetNonvisibleUserAccessLogRes(
            entries=[
                admin_pb2.NonvisibleUserAccessLogEntry(
                    time=Timestamp_from_datetime(access.time),
                    access_type=nonvisibleuseraccesstype2api[access.access_type],
                    target_state=nonvisibleuserstate2api[access.target_state],
                    target_user_id=access.target_user_id,
                    actor_user_id=Int64Value(value=access.actor_user_id) if access.actor_user_id is not None else None,
                    actor_username=actor_username or "",
                    ip_address=access.ip_address or "",
                    user_agent=access.user_agent or "",
                    sofa=access.sofa or "",
                )
                for access, actor_username in rows
            ]
        )

    def EditDiscussion(
        self, request: admin_pb2.EditDiscussionReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        discussion = session.execute(
            select(Discussion).where(Discussion.id == request.discussion_id)
        ).scalar_one_or_none()
        if not discussion:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "discussion_not_found")
        if request.new_title:
            discussion.title = strip_text(request.new_title)
        if request.new_content:
            discussion.content = strip_text(request.new_content)
        return empty_pb2.Empty()

    def DeleteDiscussion(
        self, request: admin_pb2.AdminDeleteDiscussionReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        discussion = session.execute(
            select(Discussion).where(Discussion.id == request.discussion_id)
        ).scalar_one_or_none()
        if not discussion:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "discussion_not_found")
        if discussion.deleted is not None:
            return empty_pb2.Empty()
        session.add(
            DiscussionVersion(
                discussion_id=discussion.id,
                editor_user_id=context.user_id,
                change_type=ContentChangeType.delete,
                old_title=discussion.title,
                new_title=None,
                old_content=discussion.content,
                new_content=None,
            )
        )
        discussion.deleted = now()
        return empty_pb2.Empty()

    def EditReply(self, request: admin_pb2.EditReplyReq, context: CouchersContext, session: Session) -> empty_pb2.Empty:
        database_id, depth = unpack_thread_id(request.reply_id)
        if depth == 1:
            obj: Comment | Reply | None = session.execute(
                select(Comment).where(Comment.id == database_id)
            ).scalar_one_or_none()
        elif depth == 2:
            obj = session.execute(select(Reply).where(Reply.id == database_id)).scalar_one_or_none()
        else:
            obj = None

        if not obj:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:object_not_found")
        old_content = obj.content
        new_content = strip_text(request.new_content)
        if depth == 1:
            session.add(
                CommentVersion(
                    comment_id=database_id,
                    editor_user_id=context.user_id,
                    change_type=ContentChangeType.edit,
                    old_content=old_content,
                    new_content=new_content,
                )
            )
        else:
            session.add(
                ReplyVersion(
                    reply_id=database_id,
                    editor_user_id=context.user_id,
                    change_type=ContentChangeType.edit,
                    old_content=old_content,
                    new_content=new_content,
                )
            )
        obj.content = new_content
        return empty_pb2.Empty()

    def AddUsersToModerationUserList(
        self, request: admin_pb2.AddUsersToModerationUserListReq, context: CouchersContext, session: Session
    ) -> admin_pb2.AddUsersToModerationUserListRes:
        """Add multiple users to a moderation user list. If no moderation list is provided, a new one is created.
        Id of the moderation list is returned."""
        req_users = request.users
        users = []

        for req_user in req_users:
            user = find_user_by_username_or_email_or_id(session, context, req_user)
            users.append(user)

        if request.moderation_list_id:
            moderation_user_list = session.get(ModerationUserList, request.moderation_list_id)
            if not moderation_user_list:
                context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:moderation_user_list_not_found")
        # Create a new moderation user list if no one is provided
        else:
            moderation_user_list = ModerationUserList()
            session.add(moderation_user_list)
            session.flush()

        # Add users to the moderation list only if not already in it
        for user in users:
            if user not in moderation_user_list.users:
                moderation_user_list.users.append(user)
            log_admin_action(session, context, user, "add_to_moderation_list")

        return admin_pb2.AddUsersToModerationUserListRes(moderation_list_id=moderation_user_list.id)

    def ListModerationUserLists(
        self, request: admin_pb2.ListModerationUserListsReq, context: CouchersContext, session: Session
    ) -> admin_pb2.ListModerationUserListsRes:
        """Lists all moderation user lists for a user."""
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        moderation_lists = [
            admin_pb2.ModerationList(
                moderation_list_id=ml.id,
                members=[_user_to_details(session, u) for u in ml.users],
            )
            for ml in user.moderation_user_lists
        ]
        return admin_pb2.ListModerationUserListsRes(moderation_lists=moderation_lists)

    def RemoveUserFromModerationUserList(
        self, request: admin_pb2.RemoveUserFromModerationUserListReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        """Removes a user from a provided moderation user list."""
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        if not request.moderation_list_id:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:missing_moderation_user_list_id")

        moderation_user_list = session.get(ModerationUserList, request.moderation_list_id)
        if not moderation_user_list:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:moderation_user_list_not_found")
        if user not in moderation_user_list.users:
            context.abort_with_error_code(
                grpc.StatusCode.FAILED_PRECONDITION, "admin:user_not_in_the_moderation_user_list"
            )

        moderation_user_list.users.remove(user)
        log_admin_action(session, context, user, "remove_from_moderation_list")

        if len(moderation_user_list.users) == 0:
            session.delete(moderation_user_list)

        return empty_pb2.Empty()

    def CreateAccountDeletionLink(
        self, request: admin_pb2.CreateAccountDeletionLinkReq, context: CouchersContext, session: Session
    ) -> admin_pb2.CreateAccountDeletionLinkRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        token = AccountDeletionToken(token=urlsafe_secure_token(), user_id=user.id, expiry=now() + timedelta(hours=2))
        session.add(token)
        log_admin_action(session, context, user, "create_account_deletion_link", level=AdminActionLevel.high)
        return admin_pb2.CreateAccountDeletionLinkRes(
            account_deletion_confirm_url=urls.delete_account_link(account_deletion_token=token.token)
        )

    def AccessStats(
        self, request: admin_pb2.AccessStatsReq, context: CouchersContext, session: Session
    ) -> admin_pb2.AccessStatsRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        start_time = (
            to_aware_datetime(request.start_time) if request.HasField("start_time") else now() - timedelta(days=90)
        )
        end_time = to_aware_datetime(request.end_time) if request.HasField("end_time") else now()

        user_activity = session.execute(
            select(
                UserActivity.ip_address,
                UserActivity.user_agent,
                func.sum(UserActivity.api_calls),
                func.count(UserActivity.period),
                func.min(UserActivity.period),
                func.max(UserActivity.period),
            )
            .where(UserActivity.user_id == user.id)
            .where(UserActivity.period >= start_time)
            .where(UserActivity.period <= end_time)
            .order_by(func.max(UserActivity.period).desc())
            .group_by(UserActivity.ip_address, UserActivity.user_agent)
        ).all()

        out = admin_pb2.AccessStatsRes()

        for ip_address, user_agent, api_call_count, periods_count, first_seen, last_seen in user_activity:
            ip_address_str = str(ip_address) if ip_address is not None else None
            user_agent_data = user_agents_parse(user_agent or "")
            asn = geoip_asn(ip_address_str)
            out.stats.append(
                admin_pb2.AccessStat(
                    ip_address=ip_address_str,
                    asn=str(asn[0]) if asn else None,
                    asorg=str(asn[1]) if asn else None,
                    asnetwork=str(asn[2]) if asn else None,
                    user_agent=user_agent,
                    operating_system=user_agent_data.os.family,
                    browser=user_agent_data.browser.family,
                    device=user_agent_data.device.family,
                    approximate_location=geoip_approximate_location(ip_address_str) or "Unknown",
                    api_call_count=api_call_count,
                    periods_count=periods_count,
                    first_seen=Timestamp_from_datetime(first_seen),
                    last_seen=Timestamp_from_datetime(last_seen),
                )
            )

        return out

    def SetLastDonated(
        self, request: admin_pb2.SetLastDonatedReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        if request.HasField("last_donated"):
            user.last_donated = to_aware_datetime(request.last_donated)
        else:
            user.last_donated = None

        log_admin_action(session, context, user, "set_last_donated")
        return _user_to_details(session, user)

    def CreateAdminTag(
        self, request: admin_pb2.CreateAdminTagReq, context: CouchersContext, session: Session
    ) -> admin_pb2.AdminTagInfo:
        if not strip_text(request.tag):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:tag_cant_be_empty")
        existing = session.execute(select(AdminTag).where(AdminTag.tag == strip_text(request.tag))).scalar_one_or_none()
        if existing:
            context.abort_with_error_code(grpc.StatusCode.ALREADY_EXISTS, "admin:tag_already_exists")
        admin_tag = AdminTag(tag=strip_text(request.tag))
        session.add(admin_tag)
        session.flush()
        return admin_pb2.AdminTagInfo(admin_tag_id=admin_tag.id, tag=admin_tag.tag)

    def ListAdminTags(
        self, request: admin_pb2.ListAdminTagsReq, context: CouchersContext, session: Session
    ) -> admin_pb2.ListAdminTagsRes:
        tags = session.execute(select(AdminTag).order_by(AdminTag.tag)).scalars().all()
        return admin_pb2.ListAdminTagsRes(
            tags=[admin_pb2.AdminTagInfo(admin_tag_id=tag.id, tag=tag.tag) for tag in tags]
        )

    def AddAdminTagToUser(
        self, request: admin_pb2.AddAdminTagToUserReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        admin_tag = session.execute(select(AdminTag).where(AdminTag.tag == request.tag)).scalar_one_or_none()
        if not admin_tag:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:tag_not_found")
        existing = session.execute(
            select(UserAdminTag).where(UserAdminTag.user_id == user.id, UserAdminTag.admin_tag_id == admin_tag.id)
        ).scalar_one_or_none()
        if existing:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:user_already_has_admin_tag")
        session.add(UserAdminTag(user_id=user.id, admin_tag_id=admin_tag.id))
        session.flush()
        log_admin_action(session, context, user, "add_tag", tag=request.tag)
        return _user_to_details(session, user)

    def RemoveAdminTagFromUser(
        self, request: admin_pb2.RemoveAdminTagFromUserReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        admin_tag = session.execute(select(AdminTag).where(AdminTag.tag == request.tag)).scalar_one_or_none()
        if not admin_tag:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:tag_not_found")
        user_admin_tag = session.execute(
            select(UserAdminTag).where(UserAdminTag.user_id == user.id, UserAdminTag.admin_tag_id == admin_tag.id)
        ).scalar_one_or_none()
        if not user_admin_tag:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:user_does_not_have_admin_tag")
        session.delete(user_admin_tag)
        session.flush()
        log_admin_action(session, context, user, "remove_tag", tag=request.tag)
        return _user_to_details(session, user)

    def SetModScore(
        self, request: admin_pb2.SetModScoreReq, context: CouchersContext, session: Session
    ) -> admin_pb2.UserDetails:
        user = find_user_by_username_or_email_or_id(session, context, request.user)
        user.mod_score = request.mod_score
        log_admin_action(session, context, user, "set_mod_score", note=f"mod_score={request.mod_score}")
        return _user_to_details(session, user)

    def ListAdminActions(
        self, request: admin_pb2.ListAdminActionsReq, context: CouchersContext, session: Session
    ) -> admin_pb2.ListAdminActionsRes:
        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)

        admin_user = aliased(User)
        target_user = aliased(User)

        statement = (
            select(AdminAction, admin_user.username, target_user.username)
            .join(admin_user, AdminAction.admin_user_id == admin_user.id)
            .join(target_user, AdminAction.target_user_id == target_user.id)
        )

        if request.admin_user_id:
            statement = statement.where(AdminAction.admin_user_id == request.admin_user_id)
        if request.target_user_id:
            statement = statement.where(AdminAction.target_user_id == request.target_user_id)
        if request.page_token:
            statement = statement.where(AdminAction.id < int(request.page_token))

        statement = statement.order_by(AdminAction.id.desc()).limit(page_size + 1)

        rows = session.execute(statement).all()

        action_pbs = [
            admin_pb2.AdminActionLog(
                admin_action_id=action.id,
                created=Timestamp_from_datetime(action.created),
                admin_user_id=action.admin_user_id,
                admin_username=admin_username,
                action_type=action.action_type,
                level=adminactionlevel2api[action.level],
                note=action.note or "",
                data=json.dumps(action.data) if action.data is not None else "",
                tag=action.tag or "",
                target_user_id=action.target_user_id,
                target_username=target_username,
            )
            for action, admin_username, target_username in rows[:page_size]
        ]

        return admin_pb2.ListAdminActionsRes(
            admin_actions=action_pbs,
            next_page_token=str(rows[page_size - 1][0].id) if len(rows) > page_size else None,
        )

    def ListUserUploads(
        self, request: admin_pb2.ListUserUploadsReq, context: CouchersContext, session: Session
    ) -> admin_pb2.ListUserUploadsRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        page_size = min(MAX_PAGINATION_LENGTH, request.page_size or MAX_PAGINATION_LENGTH)

        statement = (
            select(Upload)
            .where(Upload.creator_user_id == user.id)
            .options(
                undefer(Upload.metadata_parsed),
                undefer(Upload.metadata_parse_error),
                undefer(Upload.original_filename),
                undefer(Upload.original_format),
                undefer(Upload.original_size),
                undefer(Upload.original_width),
                undefer(Upload.original_height),
            )
        )
        if request.page_token:
            cursor_created = session.execute(
                select(Upload.created).where(Upload.key == request.page_token)
            ).scalar_one()
            statement = statement.where(tuple_(Upload.created, Upload.key) < (cursor_created, request.page_token))

        uploads = (
            session.execute(statement.order_by(Upload.created.desc(), Upload.key.desc()).limit(page_size + 1))
            .scalars()
            .all()
        )

        page = uploads[:page_size]
        uses_by_key = get_upload_uses_for_keys(session, [upload.key for upload in page])

        return admin_pb2.ListUserUploadsRes(
            uploads=[
                admin_pb2.UserUpload(
                    key=upload.key,
                    filename=upload.filename,
                    full_url=upload.full_url,
                    thumbnail_url=upload.thumbnail_url,
                    credit=upload.credit or "",
                    created=Timestamp_from_datetime(upload.created),
                    metadata=_upload_metadata_to_pb(upload),
                    uses=[
                        admin_pb2.UploadUse(
                            type=uploadusetype2api[use.use_type],
                            is_current=use.is_current,
                            user_id=use.user_id,
                            event_id=use.event_id,
                            page_id=use.page_id,
                            event_recurrence_id=use.event_recurrence_id,
                            url=use.url,
                        )
                        for use in uses_by_key.get(upload.key, [])
                    ],
                )
                for upload in page
            ],
            next_page_token=uploads[page_size - 1].key if len(uploads) > page_size else None,
        )

    def ExportUserData(
        self, request: admin_pb2.ExportUserDataReq, context: CouchersContext, session: Session
    ) -> admin_pb2.ExportUserDataRes:
        user = find_user_by_username_or_email_or_id(session, context, request.user)

        generated = now()
        export = generate_user_data_export(session, user, generated)
        log_admin_action(session, context, user, "export_user_data")

        return admin_pb2.ExportUserDataRes(
            user_id=user.id,
            generated=Timestamp_from_datetime(generated),
            filename=f"couchers-data-export-{user.username}-{generated.date().isoformat()}.json",
            json=MessageToJson(
                export, indent=2, preserving_proto_field_name=True, always_print_fields_with_no_presence=True
            ),
        )

    def CreateOTAPackage(
        self, request: admin_pb2.CreateOTAPackageReq, context: CouchersContext, session: Session
    ) -> admin_pb2.OTAPackage:
        platform = api2otaplatform.get(request.platform)
        if platform is None:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:invalid_ota_platform")

        if not request.version:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:invalid_ota_version")

        existing = session.execute(
            select(OTAPackage.id).where(OTAPackage.platform == platform).where(OTAPackage.version == request.version)
        ).scalar_one_or_none()
        if existing is not None:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "admin:ota_package_already_exists")

        # Read the keying/ordering fields out of the manifest we're about to serve, so the row can't
        # disagree with the bytes on the CDN.
        cdn_root = context.get_string_value("native_ota_cdn_root", "https://cdn.couchers.org/native/ota")
        _content_type, body = _fetch_signed_manifest(
            _native_ota_manifest_url(cdn_root=cdn_root, version=request.version, platform=platform.name)
        )
        manifest = _extract_ota_manifest(body)
        fingerprint = manifest.get("runtimeVersion") if manifest else None
        manifest_id = manifest.get("id") if manifest else None
        created_at_raw = manifest.get("createdAt") if manifest else None
        if (
            manifest is None
            or not isinstance(fingerprint, str)
            or not fingerprint
            or not isinstance(manifest_id, str)
            or not manifest_id
            or not isinstance(created_at_raw, str)
            or not created_at_raw
        ):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:invalid_ota_manifest")
        try:
            manifest_created_at = datetime.fromisoformat(created_at_raw)
        except ValueError:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:invalid_ota_manifest")
        if manifest_created_at.tzinfo is None:
            manifest_created_at = manifest_created_at.replace(tzinfo=UTC)

        package = OTAPackage(
            creator_user_id=context.user_id,
            platform=platform,
            fingerprint=fingerprint,
            version=request.version,
            manifest_created_at=manifest_created_at,
            manifest_id=manifest_id,
        )
        session.add(package)
        session.flush()

        return _ota_package_to_pb(package, _live_ota_package_ids(session))

    def ListOTAPackages(
        self, request: admin_pb2.ListOTAPackagesReq, context: CouchersContext, session: Session
    ) -> admin_pb2.ListOTAPackagesRes:
        statement = select(OTAPackage).order_by(OTAPackage.manifest_created_at.desc(), OTAPackage.id.desc())
        if request.platform != admin_pb2.OTA_PLATFORM_UNSPECIFIED:
            platform = api2otaplatform.get(request.platform)
            if platform is None:
                context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:invalid_ota_platform")
            statement = statement.where(OTAPackage.platform == platform)
        if request.fingerprint:
            statement = statement.where(OTAPackage.fingerprint == request.fingerprint)
        if not request.include_banned:
            statement = statement.where(OTAPackage.banned_at.is_(None))

        packages = session.execute(statement).scalars().all()
        live_ids = _live_ota_package_ids(session)
        return admin_pb2.ListOTAPackagesRes(packages=[_ota_package_to_pb(package, live_ids) for package in packages])

    def BanOTAPackage(
        self, request: admin_pb2.BanOTAPackageReq, context: CouchersContext, session: Session
    ) -> admin_pb2.OTAPackage:
        # Bans are irreversible — to roll back an accidental ban, republish the bundle as a new
        # package — so a reason is required for the audit trail.
        if not strip_text(request.reason):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "admin:ota_ban_reason_required")

        package = session.execute(
            select(OTAPackage).where(OTAPackage.id == request.ota_package_id)
        ).scalar_one_or_none()
        if package is None:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "admin:ota_package_not_found")

        if package.banned_at is None:
            package.banned_at = now()
            package.banned_by_user_id = context.user_id
            package.banned_reason = request.reason
        session.flush()

        return _ota_package_to_pb(package, _live_ota_package_ids(session))
