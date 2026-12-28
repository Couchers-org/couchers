"""Add host request date history

Revision ID: 0222
Revises: 0221
Create Date: 2026-12-23 09:22:35.226203

"""

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0222"
down_revision = "0221"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "host_request_date_history",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("time", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("host_request_id", sa.BigInteger(), nullable=False),
        sa.Column("from_date", sa.Date(), nullable=False),
        sa.Column("to_date", sa.Date(), nullable=False),
        sa.ForeignKeyConstraint(
            ["host_request_id"],
            ["host_requests.id"],
            name=op.f("fk_host_request_date_history_host_request_id_host_requests"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_host_request_date_history")),
    )
    op.create_index(
        "ix_host_request_date_history_host_request_id_time",
        "host_request_date_history",
        ["host_request_id", "time"],
        unique=False,
    )
    # Backfill each host request's dates as of its creation.
    # No real stays have had date changes yet.
    op.execute("""
        INSERT INTO host_request_date_history (time, host_request_id, from_date, to_date)
        SELECT conversations.created, host_requests.id, host_requests.from_date, host_requests.to_date
        FROM host_requests
        JOIN conversations ON conversations.id = host_requests.id
        ORDER BY conversations.created, host_requests.id
    """)


def downgrade() -> None:
    op.drop_index("ix_host_request_date_history_host_request_id_time", table_name="host_request_date_history")
    op.drop_table("host_request_date_history")
