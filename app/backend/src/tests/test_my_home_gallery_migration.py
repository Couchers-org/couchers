from importlib import import_module

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import select

from couchers.db import session_scope
from couchers.models import PhotoGallery, PhotoGalleryItem, User
from tests.fixtures.db import generate_user, make_user_invisible

migration = import_module("couchers.migrations.versions.0221_add_my_home_gallery")


def test_my_home_gallery_migration(db):
    active, _ = generate_user()
    deleted, _ = generate_user(delete_user=True, complete_profile=False)
    banned, _ = generate_user(complete_profile=False)
    make_user_invisible(banned.id)
    profiles = {user.id: user.profile_gallery_id for user in (active, deleted, banned)}

    with session_scope() as session, Operations.context(MigrationContext.configure(session.connection())):
        photos = select(PhotoGalleryItem.gallery_id, PhotoGalleryItem.upload_key)
        original_photo = session.execute(photos).one()

        # Restore the pre-migration schema with existing profile galleries and a photo.
        migration.downgrade()
        assert set(session.scalars(select(PhotoGallery.id))) == set(profiles.values())
        assert session.execute(photos).one() == original_photo

        migration.upgrade()
        users = session.scalars(select(User)).all()
        assert {user.id: user.profile_gallery_id for user in users} == profiles
        for user in users:
            assert len(user.galleries) == 2
            assert user.my_home_gallery is not None
            assert user.my_home_gallery.owner_user_id == user.id
            assert user.my_home_gallery.id != user.profile_gallery_id
            assert not user.my_home_gallery.photos
        assert session.execute(photos).one() == original_photo
