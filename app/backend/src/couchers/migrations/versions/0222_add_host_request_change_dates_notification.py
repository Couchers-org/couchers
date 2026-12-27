"""Add host request change dates notification

Revision ID: 0222
Revises: 0221
"""

from alembic import op

revision = "0222"
down_revision = "0221"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TYPE notificationtopicaction ADD VALUE 'host_request__change_dates'")


def downgrade() -> None:
    raise Exception("Can't downgrade")
