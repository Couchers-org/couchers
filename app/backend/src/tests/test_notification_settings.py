from collections import Counter

import pytest

from couchers.i18n.locales import DEFAULT_LOCALE
from couchers.models.notifications import NotificationTopicAction
from couchers.notifications.definitions import notification_settings
from couchers.notifications.quick_links import can_unsubscribe_topic_key
from couchers.notifications.render_email import get_topic_action_unsubscribe_text, get_topic_key_unsubscribe_text
from couchers.notifications.settings import NOT_IN_SETTINGS, settings_layout
from couchers.notifications.utils import get_topic_action_description


def test_each_visible_setting_appears_once_in_layout() -> None:
    names = []
    for _, group in settings_layout:
        for topic, _, items in group:
            for setting in items:
                assert setting.topic == topic
                names.append(setting.name)
    assert sorted(names) == sorted(setting.name for setting in notification_settings if setting not in NOT_IN_SETTINGS)


def test_each_notification_has_one_setting() -> None:
    actions = Counter(action for setting in notification_settings for action in setting.topic_actions)
    assert actions == Counter(NotificationTopicAction)


def test_all_notifications_have_descriptions() -> None:
    for topic_action in NotificationTopicAction:
        # Will throw if there's no string
        assert get_topic_action_description(topic_action, locales=[DEFAULT_LOCALE]) != ""


def test_topic_action_unsubscribe_text_iff_unsubscribable() -> None:
    for topic_action in NotificationTopicAction:
        if topic_action.is_critical:
            with pytest.raises(ValueError):
                get_topic_action_unsubscribe_text(topic_action)
        else:
            assert get_topic_action_unsubscribe_text(topic_action)


def test_topic_key_unsubscribe_text_iff_unsubscribable() -> None:
    for topic_action in NotificationTopicAction:
        if can_unsubscribe_topic_key(topic_action):
            assert get_topic_key_unsubscribe_text(topic_action)
        else:
            with pytest.raises(ValueError):
                get_topic_key_unsubscribe_text(topic_action)
