"""Add a home gallery for every user.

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
    op.add_column("users", sa.Column("home_gallery_id", sa.BigInteger(), nullable=True))
    op.execute(
        """
        WITH new_galleries AS (
            INSERT INTO photo_galleries (owner_user_id)
            SELECT id FROM users
            RETURNING id, owner_user_id
        )
        UPDATE users
        SET home_gallery_id = new_galleries.id
        FROM new_galleries
        WHERE users.id = new_galleries.owner_user_id
        """
    )
    op.create_foreign_key(
        op.f("fk_users_home_gallery_id_photo_galleries"), "users", "photo_galleries", ["home_gallery_id"], ["id"]
    )


def downgrade() -> None:
    op.drop_constraint(op.f("fk_users_home_gallery_id_photo_galleries"), "users", type_="foreignkey")
    # Remove gallery entries, leaving the uploads and their other uses intact.
    op.execute(
        """
        DELETE FROM photo_gallery_items USING users, photo_galleries
        WHERE photo_gallery_items.gallery_id = photo_galleries.id
        AND photo_galleries.id = users.home_gallery_id
        AND photo_galleries.owner_user_id = users.id
        """
    )
    op.execute(
        """
        DELETE FROM photo_galleries USING users
        WHERE photo_galleries.id = users.home_gallery_id
        AND photo_galleries.owner_user_id = users.id
        """
    )
    op.drop_column("users", "home_gallery_id")
