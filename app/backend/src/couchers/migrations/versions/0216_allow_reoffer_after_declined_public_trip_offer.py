"""Let a host offer again on a public trip after their offer is declined

Revision ID: 0216
Revises: 0215
Create Date: 2026-12-04 12:00:00.000000

"""

from alembic import op

# revision identifiers, used by Alembic.
revision = "0216"
down_revision = "0215"
branch_labels = None
depends_on = None


def _recreate_index(where: str) -> None:
    with op.get_context().autocommit_block():
        op.drop_index(
            "ix_host_requests_one_active_offer_per_trip",
            table_name="host_requests",
            postgresql_concurrently=True,
            if_exists=True,
        )
        op.create_index(
            "ix_host_requests_one_active_offer_per_trip",
            "host_requests",
            ["public_trip_id", "initiator_user_id"],
            unique=True,
            postgresql_where=where,
            postgresql_concurrently=True,
        )


def upgrade() -> None:
    _recreate_index("proposal_kind = 'invitation' AND status NOT IN ('cancelled', 'rejected')")


def downgrade() -> None:
    # fails if a host has since offered again after a decline
    _recreate_index("proposal_kind = 'invitation' AND status != 'cancelled'")
