"""Add patron feature notifications

Revision ID: 0226
Revises: 0225
"""

from alembic import op

revision = "0226"
down_revision = "0225"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TYPE notificationtopicaction ADD VALUE 'general__patron_feature'")


def downgrade() -> None:
    raise Exception("Can't downgrade")
