"""Backfill moderation state on host request missed messages notifications

Revision ID: 0216
Revises: 0215
"""

from alembic import op

revision = "0216"
down_revision = "0215"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE notifications n
        SET moderation_state_id = hr.moderation_state_id
        FROM host_requests hr
        WHERE n.topic_action = 'host_request__missed_messages'
          AND n.moderation_state_id IS NULL
          AND n.key ~ '^[0-9]+$'
          AND n.key::bigint = hr.id
        """
    )


def downgrade() -> None:
    # backfilled values can't be told apart from ones set by the job, and leaving them set is harmless
    pass
