"""Rename host request status rejected to declined

Revision ID: 0217
Revises: 0216
"""

from alembic import op

revision = "0217"
down_revision = "0216"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TYPE hostrequeststatus RENAME VALUE 'rejected' TO 'declined'")


def downgrade() -> None:
    op.execute("ALTER TYPE hostrequeststatus RENAME VALUE 'declined' TO 'rejected'")
