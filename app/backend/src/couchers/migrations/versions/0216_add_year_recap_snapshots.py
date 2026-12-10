"""Add the year_recap_snapshots table

Revision ID: 0216
Revises: 0215
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0216"
down_revision = "0215"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "year_recap_snapshots",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("computed", sa.DateTime(timezone=True), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("highlights", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_year_recap_snapshots_user_id_users")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_year_recap_snapshots")),
        sa.UniqueConstraint("user_id", "year", name=op.f("uq_year_recap_snapshots_user_id")),
    )


def downgrade() -> None:
    op.drop_table("year_recap_snapshots")
