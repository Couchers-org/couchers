"""Add users.short_city, the city shortened for compact displays

Revision ID: 0225
Revises: 0224
Create Date: 2026-12-28 00:00:00.000000

"""

import re

import sqlalchemy as sa
from alembic import op

revision = "0225"
down_revision = "0224"
branch_labels = None
depends_on = None


# A frozen copy of couchers.helpers.locations.short_city as of this migration, so the backfill doesn't change
# if the helper does.
_SEPARATORS = re.compile(r"\s*[,，、]\s*")
_POSTCODE_PART = re.compile(r"^\d{2,6}(?:[- ]\d{3,4})?$")
_LEADING_POSTCODE = re.compile(r"^\d{4,6}\s+")
_TRAILING_POSTCODE = re.compile(r"\s+\d{4,6}$")
_WRAPPER_PREFIXES = ("City of ",)
_WRAPPER_SUFFIXES = (" Metropolitan City", " Municipality")
_KNOWN_WRAPPERS = {
    "autonomous city of buenos aires": "Buenos Aires",
    "ciudad autónoma de buenos aires": "Buenos Aires",
    "greater london": "London",
    "nairobi county": "Nairobi",
    "special capital region of jakarta": "Jakarta",
}


def _unwrap(part: str) -> str:
    if part.lower() in _KNOWN_WRAPPERS:
        return _KNOWN_WRAPPERS[part.lower()]
    for prefix in _WRAPPER_PREFIXES:
        if part.startswith(prefix) and len(part) > len(prefix):
            return part[len(prefix) :]
    for suffix in _WRAPPER_SUFFIXES:
        if part.endswith(suffix) and len(part) > len(suffix):
            return part[: -len(suffix)]
    return part


def _without_postcode(part: str) -> str:
    if _POSTCODE_PART.match(part):
        return ""
    return _TRAILING_POSTCODE.sub("", _LEADING_POSTCODE.sub("", part))


def _short_city(city: str) -> str:
    stripped = city.strip()
    for part in _SEPARATORS.split(stripped):
        name = _unwrap(_without_postcode(part.strip())).strip()
        if name:
            return name
    return stripped


def _create_lite_users(with_short_city: bool) -> None:
    short_city_column = "users.short_city," if with_short_city else ""
    op.execute("DROP MATERIALIZED VIEW IF EXISTS lite_users")
    op.execute(f"""
        CREATE MATERIALIZED VIEW lite_users AS
        SELECT
            users.id,
            users.username,
            users.name,
            users.city,
            {short_city_column}
            date_part('year', age(users.birthdate)) AS age,
            users.geom,
            users.geom_radius AS radius,
            (users.banned_at IS NULL AND users.deleted_at IS NULL) AS is_visible,
            users.shadowed_at,
            uploads.filename AS avatar_filename,
            ((users.profile_gallery_id IS NOT NULL)
                AND EXISTS (SELECT 1 AS anon_1 FROM photo_gallery_items WHERE photo_gallery_items.gallery_id = users.profile_gallery_id)
                AND users.about_me_length >= 150) AS has_completed_profile,
            (coalesce(length(users.about_place), 0) >= 50) AS has_completed_my_home,
            COALESCE(sv_subquery."true", false) AS has_strong_verification,
            CAST(json_build_object(
                'type', 'Feature',
                'geometry', CAST(ST_AsGeoJSON(users.geom, 5) AS json),
                'properties', json_build_object('id', users.id, 'has_completed_profile',
                    ((users.profile_gallery_id IS NOT NULL)
                        AND EXISTS (SELECT 1 AS anon_2 FROM photo_gallery_items WHERE photo_gallery_items.gallery_id = users.profile_gallery_id)
                        AND users.about_me_length >= 150))
            ) AS text) AS geojson
        FROM users
        LEFT OUTER JOIN (
            SELECT DISTINCT ON (photo_gallery_items.gallery_id)
                photo_gallery_items.gallery_id,
                photo_gallery_items.upload_key
            FROM photo_gallery_items
            ORDER BY photo_gallery_items.gallery_id, photo_gallery_items.position
        ) avatar_photo ON avatar_photo.gallery_id = users.profile_gallery_id
        LEFT OUTER JOIN uploads ON uploads.key = avatar_photo.upload_key
        LEFT OUTER JOIN
            (SELECT DISTINCT
                users_1.id,
                true AS "true"
            FROM strong_verification_attempts JOIN users users_1 ON users_1.id = strong_verification_attempts.user_id
            WHERE
                (strong_verification_attempts.user_id = users_1.id AND (strong_verification_attempts.status = 'succeeded')
                AND COALESCE(timezone('Etc/UTC', strong_verification_attempts.passport_expiry_date::timestamp without time zone) >= now(), false)
                AND strong_verification_attempts.passport_date_of_birth = users_1.birthdate
                AND (
                    (users_1.gender = 'Woman' AND strong_verification_attempts.passport_sex = 'female')
                    OR (users_1.gender = 'Man' AND strong_verification_attempts.passport_sex = 'male')
                    OR strong_verification_attempts.passport_sex = 'unspecified'
                    OR users_1.has_passport_sex_gender_exception = true
                ))
            ) sv_subquery
        ON sv_subquery.id = users.id
    """)
    op.execute("CREATE UNIQUE INDEX uq_lite_users_id ON lite_users(id)")
    op.execute("CREATE UNIQUE INDEX uq_lite_users_username ON lite_users(username)")
    op.execute("CREATE INDEX ix_lite_users_id_visible ON lite_users USING hash (id) WHERE is_visible")
    op.execute("CREATE INDEX ix_lite_users_username_visible ON lite_users USING hash (username) WHERE is_visible")
    op.execute("CREATE INDEX idx_lite_users_geom ON lite_users USING gist (geom)")


def upgrade() -> None:
    op.add_column("users", sa.Column("short_city", sa.String(), nullable=True))

    # one update joined to a temp table, rather than a scan of users per distinct city
    conn = op.get_bind()
    cities = conn.execute(sa.text("SELECT DISTINCT city FROM users")).scalars().all()
    conn.execute(
        sa.text("CREATE TEMPORARY TABLE short_cities (city varchar PRIMARY KEY, short_city varchar) ON COMMIT DROP")
    )
    if cities:
        conn.execute(
            sa.text("INSERT INTO short_cities (city, short_city) VALUES (:city, :short_city)"),
            [{"city": city, "short_city": _short_city(city)} for city in cities],
        )
    conn.execute(
        sa.text(
            "UPDATE users SET short_city = short_cities.short_city FROM short_cities WHERE users.city = short_cities.city"
        )
    )

    # stays nullable: code from before this column can still insert users while this deploys
    _create_lite_users(with_short_city=True)


def downgrade() -> None:
    _create_lite_users(with_short_city=False)
    op.drop_column("users", "short_city")
