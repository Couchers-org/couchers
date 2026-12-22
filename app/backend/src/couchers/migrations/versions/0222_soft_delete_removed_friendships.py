"""Keep removed friendships with a removed status instead of deleting them

Revision ID: 0222
Revises: 0221
"""

import sqlalchemy as sa
from alembic import op

revision = "0222"
down_revision = "0221"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE friendstatus ADD VALUE IF NOT EXISTS 'removed'")

    op.add_column("friend_relationships", sa.Column("time_removed", sa.DateTime(timezone=True), nullable=True))
    op.add_column("friend_relationships", sa.Column("removed_by_user_id", sa.BigInteger(), nullable=True))
    op.create_foreign_key(
        op.f("fk_friend_relationships_removed_by_user_id_users"),
        "friend_relationships",
        "users",
        ["removed_by_user_id"],
        ["id"],
    )
    op.create_check_constraint(
        op.f("ck_friend_relationships_removed_status_fields"),
        "friend_relationships",
        "(status = 'removed') = (time_removed IS NOT NULL AND removed_by_user_id IS NOT NULL)",
    )


def downgrade() -> None:
    op.execute("DELETE FROM friend_relationships WHERE status = 'removed'")
    op.drop_constraint(op.f("ck_friend_relationships_removed_status_fields"), "friend_relationships", type_="check")
    op.drop_constraint(
        op.f("fk_friend_relationships_removed_by_user_id_users"), "friend_relationships", type_="foreignkey"
    )
    op.drop_column("friend_relationships", "removed_by_user_id")
    op.drop_column("friend_relationships", "time_removed")

    op.drop_index("ix_friend_relationships_status_to_from", table_name="friend_relationships")
    op.drop_index("uq_friend_relationships_active_pair", table_name="friend_relationships")
    op.execute("ALTER TYPE friendstatus RENAME TO friendstatus_old")
    op.execute("CREATE TYPE friendstatus AS ENUM ('pending', 'accepted', 'rejected', 'cancelled')")
    op.execute(
        "ALTER TABLE friend_relationships ALTER COLUMN status TYPE friendstatus USING status::text::friendstatus"
    )
    op.execute("DROP TYPE friendstatus_old")
    op.create_index(
        "ix_friend_relationships_status_to_from",
        "friend_relationships",
        ["status", "to_user_id", "from_user_id"],
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_friend_relationships_active_pair "
        "ON friend_relationships (least(from_user_id, to_user_id), greatest(from_user_id, to_user_id)) "
        "WHERE status IN ('pending', 'accepted')"
    )
