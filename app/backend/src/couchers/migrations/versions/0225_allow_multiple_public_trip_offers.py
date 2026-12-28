"""Allow several offers per host on a public trip, like host requests

Revision ID: 0225
Revises: 0224
Create Date: 2026-12-04 12:00:00.000000

"""

from alembic import op

# revision identifiers, used by Alembic.
revision = "0225"
down_revision = "0224"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.drop_index(
            "ix_host_requests_one_active_offer_per_trip",
            table_name="host_requests",
            postgresql_concurrently=True,
            if_exists=True,
        )


def downgrade() -> None:
    # fails if a host has since made more than one standing offer on a trip
    with op.get_context().autocommit_block():
        op.create_index(
            "ix_host_requests_one_active_offer_per_trip",
            "host_requests",
            ["public_trip_id", "initiator_user_id"],
            unique=True,
            postgresql_where="proposal_kind = 'invitation' AND status != 'cancelled'",
            postgresql_concurrently=True,
        )
