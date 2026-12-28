"""Add allowed methods to API keys

Revision ID: 0221
Revises: 0220
"""

import sqlalchemy as sa
from alembic import op

revision = "0221"
down_revision = "0220"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("sessions", sa.Column("allowed_methods", sa.ARRAY(sa.String()), nullable=True))
    op.create_check_constraint(
        op.f("ck_sessions_allowed_methods_only_on_api_keys"),
        "sessions",
        "allowed_methods IS NULL OR (is_api_key AND cardinality(allowed_methods) > 0)",
    )


def downgrade() -> None:
    # dropping the column would turn restricted keys into unrestricted ones
    op.execute("UPDATE sessions SET deleted = now() WHERE allowed_methods IS NOT NULL AND deleted IS NULL")
    op.drop_constraint(op.f("ck_sessions_allowed_methods_only_on_api_keys"), "sessions", type_="check")
    op.drop_column("sessions", "allowed_methods")
