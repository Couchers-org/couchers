"""Record periods during which users are banned, shadowed or deleted

Revision ID: 0216
Revises: 0215
"""

import sqlalchemy as sa
from alembic import op

revision = "0216"
down_revision = "0215"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_status_periods",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.Enum("banned", "shadowed", "deleted", name="userstatus"), nullable=False),
        sa.Column("time_started", sa.DateTime(timezone=True), nullable=False),
        sa.Column("started_by_user_id", sa.BigInteger(), nullable=True),
        sa.Column("started_comment", sa.String(), nullable=True),
        sa.Column("time_ended", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ended_by_user_id", sa.BigInteger(), nullable=True),
        sa.Column("ended_comment", sa.String(), nullable=True),
        sa.CheckConstraint("time_ended >= time_started", name=op.f("ck_user_status_periods_ends_after_start")),
        sa.CheckConstraint(
            "time_ended IS NOT NULL OR (ended_by_user_id IS NULL AND ended_comment IS NULL)",
            name=op.f("ck_user_status_periods_only_ended_has_end_details"),
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_user_status_periods_user_id_users")),
        sa.ForeignKeyConstraint(
            ["started_by_user_id"], ["users.id"], name=op.f("fk_user_status_periods_started_by_user_id_users")
        ),
        sa.ForeignKeyConstraint(
            ["ended_by_user_id"], ["users.id"], name=op.f("fk_user_status_periods_ended_by_user_id_users")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_user_status_periods")),
    )
    op.create_index("ix_user_status_periods_user_id_time_started", "user_status_periods", ["user_id", "time_started"])
    op.create_index(
        "ix_user_status_periods_unique_open",
        "user_status_periods",
        ["user_id", "status"],
        unique=True,
        postgresql_where=sa.text("time_ended IS NULL"),
    )
    op.execute(
        """
        INSERT INTO user_status_periods (user_id, status, time_started, started_comment)
        SELECT user_id, status, time_started, 'Already in effect when this history began'
        FROM (
            SELECT id AS user_id, 'banned'::userstatus AS status, banned_at AS time_started FROM users
            UNION ALL
            SELECT id, 'shadowed'::userstatus, shadowed_at FROM users
            UNION ALL
            SELECT id, 'deleted'::userstatus, deleted_at FROM users
        ) AS statuses
        WHERE time_started IS NOT NULL
        """
    )


def downgrade() -> None:
    op.drop_table("user_status_periods")
    sa.Enum(name="userstatus").drop(op.get_bind(), checkfirst=True)
