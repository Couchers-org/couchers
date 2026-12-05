"""Merge stay reference reminder preferences

Revision ID: 0214
Revises: 0213
"""

import sqlalchemy as sa
from alembic import op

revision = "0214"
down_revision = "0213"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE notificationtopicaction ADD VALUE IF NOT EXISTS 'reference__reminder_stay'")

    op.execute(
        """
        INSERT INTO notification_preferences
            (user_id, topic_action, delivery_type, deliver)
        SELECT
            user_id,
            'reference__reminder_stay',
            delivery_type,
            CASE
                WHEN COUNT(*) = 2 THEN BOOL_OR(deliver)
                ELSE TRUE
            END
        FROM notification_preferences
        WHERE topic_action IN (
            'reference__reminder_hosted',
            'reference__reminder_surfed'
        )
        GROUP BY user_id, delivery_type
        ON CONFLICT (user_id, topic_action, delivery_type) DO NOTHING
        """
    )


def downgrade() -> None:
    connection = op.get_bind()

    op.execute("LOCK TABLE notifications, notification_preferences IN SHARE ROW EXCLUSIVE MODE")

    has_new_notifications = connection.execute(
        sa.text(
            """
            SELECT EXISTS (
                SELECT 1 FROM notifications
                WHERE topic_action = 'reference__reminder_stay'
            )
            """
        )
    ).scalar_one()

    if has_new_notifications:
        raise RuntimeError("Cannot downgrade while stay reminder notifications exist.")

    preferences_changed = connection.execute(
        sa.text(
            """
            WITH legacy_preferences AS (
                SELECT
                    user_id,
                    delivery_type,
                    CASE
                        WHEN COUNT(*) = 2 THEN BOOL_OR(deliver)
                        ELSE TRUE
                    END AS deliver
                FROM notification_preferences
                WHERE topic_action IN (
                    'reference__reminder_hosted',
                    'reference__reminder_surfed'
                )
                GROUP BY user_id, delivery_type
            ),
            stay_preferences AS (
                SELECT user_id, delivery_type, deliver
                FROM notification_preferences
                WHERE topic_action = 'reference__reminder_stay'
            )
            SELECT EXISTS (
                SELECT 1
                FROM legacy_preferences
                FULL OUTER JOIN stay_preferences
                    USING (user_id, delivery_type)
                WHERE COALESCE(legacy_preferences.deliver, TRUE)
                    IS DISTINCT FROM
                    COALESCE(stay_preferences.deliver, TRUE)
            )
            """
        )
    ).scalar_one()

    if preferences_changed:
        raise RuntimeError(
            "Cannot downgrade: unified reminder preferences differ from the preserved legacy preferences."
        )

    op.execute(
        """
        DELETE FROM notification_preferences
        WHERE topic_action = 'reference__reminder_stay'
        """
    )
