"""Decouple notification preferences from topic actions

Revision ID: 0220
Revises: 0219
"""

from alembic import op

revision = "0220"
down_revision = "0219"
branch_labels = None
depends_on = None


_SETTING_GROUPS = """
    VALUES
        ('host_request__status_changed', ARRAY[
            'host_request__accept', 'host_request__reject', 'host_request__confirm', 'host_request__cancel'
        ]),
        ('reference__received', ARRAY['reference__receive_hosted', 'reference__receive_surfed']),
        ('reference__reminder_stay', ARRAY['reference__reminder_hosted', 'reference__reminder_surfed'])
"""


def upgrade() -> None:
    op.alter_column("notification_preferences", "topic_action", new_column_name="setting")
    op.execute(
        "ALTER TABLE notification_preferences RENAME CONSTRAINT notification_preferences_topic_action_not_null "
        "TO notification_preferences_setting_not_null"
    )
    op.execute("ALTER TABLE notification_preferences ALTER COLUMN setting TYPE varchar USING setting::text")

    # These actions default to enabled on every channel, so a missing preference counts as enabled.
    op.execute(
        f"""
        WITH setting_groups (setting, actions) AS ({_SETTING_GROUPS}),
        old_preferences AS (
            DELETE FROM notification_preferences p
            USING setting_groups g
            WHERE p.setting = ANY(g.actions)
            RETURNING p.user_id, g.setting, p.delivery_type, p.deliver, cardinality(g.actions) AS group_size
        )
        INSERT INTO notification_preferences (user_id, setting, delivery_type, deliver)
        SELECT user_id, setting, delivery_type, count(*) < group_size OR bool_or(deliver)
        FROM old_preferences
        GROUP BY user_id, setting, delivery_type, group_size
        """
    )


def downgrade() -> None:
    op.alter_column("notification_preferences", "setting", new_column_name="topic_action")
    op.execute(
        "ALTER TABLE notification_preferences RENAME CONSTRAINT notification_preferences_setting_not_null "
        "TO notification_preferences_topic_action_not_null"
    )

    # The original per-action choices cannot be recovered. Apply the shared value to each action.
    op.execute(
        f"""
        WITH setting_groups (setting, actions) AS ({_SETTING_GROUPS}),
        shared_preferences AS (
            DELETE FROM notification_preferences p
            USING setting_groups g
            WHERE p.topic_action = g.setting
            RETURNING p.user_id, g.actions, p.delivery_type, p.deliver
        )
        INSERT INTO notification_preferences (user_id, topic_action, delivery_type, deliver)
        SELECT user_id, unnest(actions), delivery_type, deliver
        FROM shared_preferences
        """
    )
    op.execute(
        "ALTER TABLE notification_preferences ALTER COLUMN topic_action "
        "TYPE notificationtopicaction USING topic_action::notificationtopicaction"
    )
