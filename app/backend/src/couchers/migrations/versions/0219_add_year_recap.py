"""Add year recap snapshots and the year recap notification

Revision ID: 0219
Revises: 0218
"""

import sqlalchemy as sa
from alembic import op

revision = "0219"
down_revision = "0218"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TYPE notificationtopicaction ADD VALUE 'general__year_recap'")
    op.create_table(
        "year_recap_snapshots",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("computed", sa.DateTime(timezone=True), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("notified", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_year_recap_snapshots_user_id_users")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_year_recap_snapshots")),
        sa.UniqueConstraint("user_id", "year", name=op.f("uq_year_recap_snapshots_user_id")),
    )


def downgrade() -> None:
    raise Exception("Can't downgrade")
