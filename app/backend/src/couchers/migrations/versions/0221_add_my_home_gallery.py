"""Add a My home gallery for every user.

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
    op.add_column("users", sa.Column("my_home_gallery_id", sa.BigInteger(), nullable=True))
    op.execute(
        """
        WITH new_galleries AS (
            INSERT INTO photo_galleries (owner_user_id)
            SELECT id FROM users
            RETURNING id, owner_user_id
        )
        UPDATE users
        SET my_home_gallery_id = new_galleries.id
        FROM new_galleries
        WHERE users.id = new_galleries.owner_user_id
        """
    )
    op.create_foreign_key(
        op.f("fk_users_my_home_gallery_id_photo_galleries"), "users", "photo_galleries", ["my_home_gallery_id"], ["id"]
    )


def downgrade() -> None:
    op.drop_constraint(op.f("fk_users_my_home_gallery_id_photo_galleries"), "users", type_="foreignkey")
    # Existing foreign keys prevent deleting a populated gallery or a profile gallery.
    op.execute(
        """
        DELETE FROM photo_galleries USING users
        WHERE photo_galleries.id = users.my_home_gallery_id
        AND photo_galleries.owner_user_id = users.id
        """
    )
    op.drop_column("users", "my_home_gallery_id")
