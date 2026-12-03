"""Add the year recap notification

Revision ID: 0217
Revises: 0216
"""

from alembic import op

revision = "0217"
down_revision = "0216"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TYPE notificationtopicaction ADD VALUE 'general__year_recap'")


def downgrade() -> None:
    raise Exception("Can't downgrade")
