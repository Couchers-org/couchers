"""Move the last notified message id from users to group chat subscriptions, and index text messages on time

Revision ID: 0221
Revises: 0220
"""

import sqlalchemy as sa
from alembic import op

revision = "0221"
down_revision = "0220"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "group_chat_subscriptions",
        sa.Column("last_notified_message_id", sa.BigInteger(), server_default=sa.text("0"), nullable=False),
    )
    # a marker at or below last_seen_message_id has no effect, so only the rest need copying
    op.execute(
        """
        UPDATE group_chat_subscriptions
        SET last_notified_message_id = users.last_notified_message_id
        FROM users
        WHERE users.id = group_chat_subscriptions.user_id
            AND users.last_notified_message_id > group_chat_subscriptions.last_seen_message_id
        """
    )
    op.drop_column("users", "last_notified_message_id")
    with op.get_context().autocommit_block():
        op.create_index(
            "ix_messages_time_text_only",
            "messages",
            ["time"],
            postgresql_where="message_type = 'text'",
            postgresql_concurrently=True,
            if_not_exists=True,
        )


def downgrade() -> None:
    raise Exception("Can't downgrade")
