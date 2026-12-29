"""Add a post-quantum layer to strong verification data

Revision ID: 0220
Revises: 0219
"""

import sqlalchemy as sa
from alembic import op
from cryptography.hazmat.primitives import hpke
from cryptography.hazmat.primitives.asymmetric.mlkem import MLKEM768PublicKey

from couchers.config import config

revision = "0220"
down_revision = "0219"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    rows = conn.execute(
        sa.text(
            "SELECT id, passport_encrypted_data FROM strong_verification_attempts "
            "WHERE passport_encrypted_data IS NOT NULL "
            "AND substring(passport_encrypted_data FROM 1 FOR 16) != 'couchers_hybrid:'::bytea"
        )
    ).all()
    if rows:
        # existing data is already a sealed box to the X25519 key, so only the ML-KEM layer is added
        suite = hpke.Suite(hpke.KEM.MLKEM768, hpke.KDF.HKDF_SHA256, hpke.AEAD.CHACHA20_POLY1305)
        public_key = MLKEM768PublicKey.from_public_bytes(
            bytes.fromhex(config.VERIFICATION_DATA_PUBLIC_KEY.split(":")[1])
        )
        for id_, data in rows:
            wrapped = b"couchers_hybrid:" + suite.encrypt(b"couchers_ecc:" + data, public_key, info=b"couchers_hybrid:")
            conn.execute(
                sa.text("UPDATE strong_verification_attempts SET passport_encrypted_data = :data WHERE id = :id"),
                {"data": wrapped, "id": id_},
            )
    op.create_check_constraint(
        op.f("ck_strong_verification_attempts_passport_encrypted_data_hybrid"),
        "strong_verification_attempts",
        "substring(passport_encrypted_data FROM 1 FOR 16) = 'couchers_hybrid:'::bytea",
    )


def downgrade() -> None:
    # unwrapping the data needs the offline private key, so it stays wrapped
    op.drop_constraint(
        op.f("ck_strong_verification_attempts_passport_encrypted_data_hybrid"),
        "strong_verification_attempts",
        type_="check",
    )
