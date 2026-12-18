import logging

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from couchers.i18n import LocalizationContext
from couchers.models import (
    NotificationDeliveryType,
    NotificationPreference,
    NotificationTopicAction,
)
from couchers.notifications.definitions import NotificationSetting, notification_settings, settings_by_name
from couchers.notifications.utils import get_topic_action_description
from couchers.proto import notifications_pb2

logger = logging.getLogger(__name__)


def get_preference(session: Session, user_id: int, setting: NotificationSetting) -> list[NotificationDeliveryType]:
    """Get the user's enabled delivery types, falling back to the setting defaults."""
    overrides = {
        res.delivery_type: res.deliver
        for res in session.execute(
            select(NotificationPreference)
            .where(NotificationPreference.user_id == user_id)
            .where(NotificationPreference.setting == setting.name)
        )
        .scalars()
        .all()
    }
    return [dt for dt in NotificationDeliveryType if overrides.get(dt, dt in setting.defaults)]


# Once a year, so members can't turn them off in the settings. The email's unsubscribe link still works.
NOT_IN_SETTINGS = {settings_by_name["general__year_recap"]}


def get_topic_actions_by_delivery_type(
    session: Session, user_id: int, delivery_type: NotificationDeliveryType
) -> set[NotificationTopicAction]:
    """
    Given push/email/digest, returns notifications that this user has enabled for that type.
    """
    overrides: dict[str, bool] = {}
    for setting_name, deliver in session.execute(
        select(NotificationPreference.setting, NotificationPreference.deliver)
        .where(NotificationPreference.user_id == user_id)
        .where(NotificationPreference.delivery_type == delivery_type)
    ).all():
        overrides[setting_name] = deliver

    enabled_topic_actions: set[NotificationTopicAction] = set()
    for setting in notification_settings:
        if overrides.get(setting.name, delivery_type in setting.defaults):
            enabled_topic_actions.update(setting.topic_actions)
    return enabled_topic_actions


def reset_preference(
    session: Session,
    user_id: int,
    setting: NotificationSetting,
    delivery_type: NotificationDeliveryType,
) -> None:
    session.execute(
        delete(NotificationPreference)
        .where(NotificationPreference.user_id == user_id)
        .where(NotificationPreference.setting == setting.name)
        .where(NotificationPreference.delivery_type == delivery_type)
    )


class PreferenceNotUserEditableError(Exception):
    pass


def set_preference(
    session: Session,
    user_id: int,
    setting: NotificationSetting,
    delivery_type: NotificationDeliveryType,
    deliver: bool,
) -> None:
    if not setting.user_editable:
        raise PreferenceNotUserEditableError()
    current_pref = session.execute(
        select(NotificationPreference)
        .where(NotificationPreference.user_id == user_id)
        .where(NotificationPreference.setting == setting.name)
        .where(NotificationPreference.delivery_type == delivery_type)
    ).scalar_one_or_none()
    if current_pref:
        current_pref.deliver = deliver
    else:
        session.add(
            NotificationPreference(
                user_id=user_id,
                setting=setting.name,
                delivery_type=delivery_type,
                deliver=deliver,
            )
        )
    session.flush()


settings_layout = [
    (
        "Core Features",
        [
            (
                "host_request",
                "Host requests and invitations",
                [
                    settings_by_name["host_request__create"],
                    settings_by_name["host_request__status_changed"],
                    settings_by_name["host_request__message"],
                    settings_by_name["host_request__missed_messages"],
                    settings_by_name["host_request__reminder"],
                ],
            ),
            (
                "activeness",
                "Activity Check-in",
                [
                    settings_by_name["activeness__probe"],
                ],
            ),
            (
                "chat",
                "Messaging",
                [
                    settings_by_name["chat__message"],
                    settings_by_name["chat__missed_messages"],
                ],
            ),
            (
                "reference",
                "References",
                [
                    settings_by_name["reference__received"],
                    settings_by_name["reference__receive_friend"],
                    settings_by_name["reference__reminder_stay"],
                ],
            ),
        ],
    ),
    (
        "Community Features",
        [
            (
                "friend_request",
                "Friend requests",
                [
                    settings_by_name["friend_request__create"],
                    settings_by_name["friend_request__accept"],
                ],
            ),
            (
                "event",
                "Events",
                [
                    settings_by_name["event__create_approved"],
                    settings_by_name["event__create_any"],
                    settings_by_name["event__update"],
                    settings_by_name["event__comment"],
                    settings_by_name["event__cancel"],
                    settings_by_name["event__delete"],
                    settings_by_name["event__invite_organizer"],
                    settings_by_name["event__reminder"],
                ],
            ),
            (
                "discussion",
                "Community discussions",
                [
                    settings_by_name["discussion__create"],
                    settings_by_name["discussion__comment"],
                ],
            ),
            (
                "thread",
                "Threads, Comments, & Replies",
                [
                    settings_by_name["thread__reply"],
                ],
            ),
        ],
    ),
    (
        "Account Settings",
        [
            (
                "onboarding",
                "Onboarding",
                [
                    settings_by_name["onboarding__reminder"],
                ],
            ),
            (
                "badge",
                "Updates to Badges on your profile",
                [
                    settings_by_name["badge__add"],
                    settings_by_name["badge__remove"],
                ],
            ),
            (
                "donation",
                "Donations",
                [
                    settings_by_name["donation__received"],
                ],
            ),
        ],
    ),
    (
        "Account Security",
        [
            (
                "password",
                "Password change",
                [
                    settings_by_name["password__change"],
                ],
            ),
            (
                "password_reset",
                "Password reset",
                [
                    settings_by_name["password_reset__start"],
                    settings_by_name["password_reset__complete"],
                ],
            ),
            (
                "email_address",
                "Email address change",
                [
                    settings_by_name["email_address__change"],
                    settings_by_name["email_address__verify"],
                ],
            ),
            (
                "account_deletion",
                "Account deletion",
                [
                    settings_by_name["account_deletion__start"],
                    settings_by_name["account_deletion__complete"],
                    settings_by_name["account_deletion__recovered"],
                ],
            ),
            (
                "api_key",
                "API keys",
                [
                    settings_by_name["api_key__create"],
                ],
            ),
            (
                "phone_number",
                "Phone number change",
                [
                    settings_by_name["phone_number__change"],
                    settings_by_name["phone_number__verify"],
                ],
            ),
            (
                "birthdate",
                "Birthdate change",
                [
                    settings_by_name["birthdate__change"],
                ],
            ),
            (
                "gender",
                "Displayed gender change",
                [
                    settings_by_name["gender__change"],
                ],
            ),
            (
                "modnote",
                "Moderator notes",
                [
                    settings_by_name["modnote__create"],
                ],
            ),
            (
                "verification",
                "Verification",
                [
                    settings_by_name["verification__sv_fail"],
                    settings_by_name["verification__sv_success"],
                ],
            ),
            (
                "postal_verification",
                "Postal Verification",
                [
                    settings_by_name["postal_verification__postcard_sent"],
                    settings_by_name["postal_verification__success"],
                    settings_by_name["postal_verification__failed"],
                ],
            ),
        ],
    ),
    (
        "Other Notifications",
        [
            (
                "general",
                "General",
                [
                    settings_by_name["general__new_blog_post"],
                ],
            ),
        ],
    ),
]


def get_user_setting_groups(
    session: Session, user_id: int, loc_context: LocalizationContext
) -> list[notifications_pb2.NotificationGroup]:
    groups = []
    for heading, group in settings_layout:
        topics = []
        for topic, name, items in group:
            actions = []
            for setting in items:
                delivery_types = get_preference(session, user_id, setting)
                description = get_topic_action_description(setting, locales=loc_context.locale_list)
                actions.append(
                    notifications_pb2.NotificationItem(
                        action=setting.action,
                        description=description,
                        user_editable=setting.user_editable,
                        push=NotificationDeliveryType.push in delivery_types,
                        email=NotificationDeliveryType.email in delivery_types,
                        digest=NotificationDeliveryType.digest in delivery_types,
                    )
                )
            topics.append(notifications_pb2.NotificationTopic(topic=topic, name=name, items=actions))
        groups.append(notifications_pb2.NotificationGroup(heading=heading, topics=topics))
    return groups
