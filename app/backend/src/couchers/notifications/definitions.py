from dataclasses import dataclass

from couchers.models import NotificationDeliveryType, NotificationTopicAction


@dataclass(frozen=True)
class NotificationSetting:
    """A delivery setting shared by one or more notification types."""

    name: str
    defaults: tuple[NotificationDeliveryType, ...]
    topic_actions: tuple[NotificationTopicAction, ...]

    @property
    def topic(self) -> str:
        return self.name.split("__", 1)[0]

    @property
    def action(self) -> str:
        return self.name.split("__", 1)[1]

    @property
    def user_editable(self) -> bool:
        return not any(topic_action.is_critical for topic_action in self.topic_actions)


dt = NotificationDeliveryType
nta = NotificationTopicAction
dt_all = (dt.email, dt.push, dt.digest)
dt_sec = (dt.email, dt.push)


notification_settings = (
    NotificationSetting("friend_request__create", dt_all, (nta.friend_request__create,)),
    NotificationSetting("friend_request__accept", dt_all, (nta.friend_request__accept,)),
    NotificationSetting("host_request__create", dt_all, (nta.host_request__create,)),
    NotificationSetting(
        "host_request__status_changed",
        dt_all,
        (nta.host_request__accept, nta.host_request__reject, nta.host_request__confirm, nta.host_request__cancel),
    ),
    NotificationSetting("host_request__message", (dt.push, dt.digest), (nta.host_request__message,)),
    NotificationSetting("host_request__missed_messages", (dt.email,), (nta.host_request__missed_messages,)),
    NotificationSetting("host_request__reminder", dt_all, (nta.host_request__reminder,)),
    NotificationSetting("activeness__probe", dt_sec, (nta.activeness__probe,)),
    NotificationSetting("reference__receive_friend", dt_all, (nta.reference__receive_friend,)),
    NotificationSetting("reference__received", dt_all, (nta.reference__receive_hosted, nta.reference__receive_surfed)),
    NotificationSetting(
        "reference__reminder_stay", dt_all, (nta.reference__reminder_hosted, nta.reference__reminder_surfed)
    ),
    NotificationSetting("badge__add", (dt.push, dt.digest), (nta.badge__add,)),
    NotificationSetting("badge__remove", (dt.push, dt.digest), (nta.badge__remove,)),
    NotificationSetting("chat__message", (dt.push, dt.digest), (nta.chat__message,)),
    NotificationSetting("chat__missed_messages", (dt.email,), (nta.chat__missed_messages,)),
    NotificationSetting("event__create_approved", dt_all, (nta.event__create_approved,)),
    NotificationSetting("event__create_any", (), (nta.event__create_any,)),
    NotificationSetting("event__update", dt_all, (nta.event__update,)),
    NotificationSetting("event__cancel", dt_all, (nta.event__cancel,)),
    NotificationSetting("event__delete", dt_all, (nta.event__delete,)),
    NotificationSetting("event__invite_organizer", dt_all, (nta.event__invite_organizer,)),
    NotificationSetting("event__reminder", dt_all, (nta.event__reminder,)),
    NotificationSetting("event__comment", dt_all, (nta.event__comment,)),
    NotificationSetting("discussion__create", (dt.digest,), (nta.discussion__create,)),
    NotificationSetting("discussion__comment", dt_all, (nta.discussion__comment,)),
    NotificationSetting("thread__reply", dt_all, (nta.thread__reply,)),
    NotificationSetting("password__change", dt_sec, (nta.password__change,)),
    NotificationSetting("email_address__change", dt_sec, (nta.email_address__change,)),
    NotificationSetting("email_address__verify", dt_sec, (nta.email_address__verify,)),
    NotificationSetting("phone_number__change", dt_sec, (nta.phone_number__change,)),
    NotificationSetting("phone_number__verify", dt_sec, (nta.phone_number__verify,)),
    NotificationSetting("password_reset__start", dt_sec, (nta.password_reset__start,)),
    NotificationSetting("password_reset__complete", dt_sec, (nta.password_reset__complete,)),
    NotificationSetting("account_deletion__start", dt_sec, (nta.account_deletion__start,)),
    NotificationSetting("account_deletion__complete", dt_sec, (nta.account_deletion__complete,)),
    NotificationSetting("account_deletion__recovered", dt_sec, (nta.account_deletion__recovered,)),
    NotificationSetting("gender__change", dt_sec, (nta.gender__change,)),
    NotificationSetting("birthdate__change", dt_sec, (nta.birthdate__change,)),
    NotificationSetting("api_key__create", dt_sec, (nta.api_key__create,)),
    NotificationSetting("donation__received", dt_sec, (nta.donation__received,)),
    NotificationSetting("onboarding__reminder", dt_sec, (nta.onboarding__reminder,)),
    NotificationSetting("modnote__create", dt_sec, (nta.modnote__create,)),
    NotificationSetting("verification__sv_fail", dt_sec, (nta.verification__sv_fail,)),
    NotificationSetting("verification__sv_success", dt_sec, (nta.verification__sv_success,)),
    NotificationSetting("postal_verification__postcard_sent", dt_sec, (nta.postal_verification__postcard_sent,)),
    NotificationSetting("postal_verification__success", dt_sec, (nta.postal_verification__success,)),
    NotificationSetting("postal_verification__failed", dt_sec, (nta.postal_verification__failed,)),
    NotificationSetting("general__new_blog_post", (dt.push, dt.digest), (nta.general__new_blog_post,)),
    NotificationSetting("general__year_recap", (dt.push, dt.email), (nta.general__year_recap,)),
)

settings_by_name = {setting.name: setting for setting in notification_settings}

settings_by_api_key = {(setting.topic, setting.action): setting for setting in notification_settings}

settings_by_topic_action = {
    topic_action: setting for setting in notification_settings for topic_action in setting.topic_actions
}
