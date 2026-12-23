"""Store session tokens and API keys as hashes

Revision ID: 0222
Revises: 0221
"""

import sqlalchemy as sa
from alembic import op

from couchers.crypto import generate_hash_signature, get_secret

revision = "0222"
down_revision = "0221"
branch_labels = None
depends_on = None


def _hash_tokens(table: str, *, store_prefix: bool) -> None:
    conn = op.get_bind()
    tokens = conn.execute(sa.text(f"SELECT DISTINCT token FROM {table}")).scalars().all()
    key = get_secret("session-token")
    set_prefix = ", token_prefix = left(hashed.token, 8)" if store_prefix else ""
    conn.execute(
        sa.text(
            f"UPDATE {table} SET token = hashed.token_hash{set_prefix} "
            "FROM unnest(CAST(:tokens AS varchar[]), CAST(:hashes AS varchar[])) AS hashed(token, token_hash) "
            f"WHERE {table}.token = hashed.token"
        ),
        {
            "tokens": tokens,
            "hashes": [generate_hash_signature(token.encode("utf8"), key).hex() for token in tokens],
        },
    )
    # changing the type rewrites the table, so the old row versions holding the raw tokens don't linger on disk
    op.execute(f"ALTER TABLE {table} ALTER COLUMN token TYPE bytea USING decode(token, 'hex')")
    op.alter_column(table, "token", new_column_name="token_hash")
    op.execute(f"ALTER TABLE {table} RENAME CONSTRAINT {table}_token_not_null TO {table}_token_hash_not_null")


def upgrade() -> None:
    op.drop_index("ix_sessions_by_token", table_name="sessions")
    op.drop_constraint(op.f("pk_sessions"), "sessions", type_="primary")
    op.drop_index("ix_session_touches_token", table_name="session_touches")

    op.add_column("sessions", sa.Column("token_prefix", sa.String(), nullable=True))

    _hash_tokens("sessions", store_prefix=True)
    _hash_tokens("session_touches", store_prefix=False)

    op.alter_column("sessions", "token_prefix", nullable=False)

    op.create_primary_key(op.f("pk_sessions"), "sessions", ["token_hash"])
    op.create_index("ix_sessions_by_token_hash", "sessions", ["token_hash"], unique=False, postgresql_using="hash")
    op.create_index("ix_session_touches_token_hash", "session_touches", ["token_hash"], unique=False)


def downgrade() -> None:
    # the raw tokens are gone, and a hash left in the token column would itself work as a token
    op.execute("UPDATE sessions SET deleted = now() WHERE deleted IS NULL")

    op.drop_column("sessions", "token_prefix")
    op.drop_index("ix_sessions_by_token_hash", table_name="sessions")
    op.drop_index("ix_session_touches_token_hash", table_name="session_touches")
    for table in ["sessions", "session_touches"]:
        op.alter_column(table, "token_hash", new_column_name="token")
        op.execute(f"ALTER TABLE {table} RENAME CONSTRAINT {table}_token_hash_not_null TO {table}_token_not_null")
        op.execute(f"ALTER TABLE {table} ALTER COLUMN token TYPE varchar USING encode(token, 'hex')")
    op.create_index("ix_sessions_by_token", "sessions", ["token"], unique=False, postgresql_using="hash")
    op.create_index("ix_session_touches_token", "session_touches", ["token"], unique=False)
