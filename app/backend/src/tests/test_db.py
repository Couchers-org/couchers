import difflib
import os
import re
import subprocess
from pathlib import Path

import pytest
from google.protobuf import empty_pb2
from sqlalchemy import select, text
from sqlalchemy.sql import func

from couchers.config import config
from couchers.constants import VALID_NAME_MAX_LENGTH
from couchers.db import _get_base_engine, apply_migrations, get_parent_node_at_location, session_scope
from couchers.jobs.handlers import DatabaseInconsistencyError, check_database_consistency
from couchers.models import User
from couchers.utils import (
    is_valid_email,
    is_valid_name,
    is_valid_user_id,
    is_valid_username,
    parse_date,
)
from tests.conftest import TEST_DB_NAME
from tests.fixtures.db import (
    create_community,
    create_schema_from_models,
    drop_database,
    generate_user,
    get_community_id,
    pg_dump_is_available,
)
from tests.test_communities import create_1d_point, testing_communities  # noqa


def test_is_valid_user_id() -> None:
    assert is_valid_user_id("10")
    assert not is_valid_user_id("1a")
    assert not is_valid_user_id("01")


def test_is_valid_email() -> None:
    assert is_valid_email("a@b.cc")
    assert is_valid_email("te.st+email.valid@a.org.au.xx.yy")
    assert is_valid_email("invalid@yahoo.co.uk")
    assert is_valid_email("user+tag@example.com")
    assert is_valid_email("first.last@example.com")
    assert not is_valid_email("invalid@.yahoo.co.uk")
    assert not is_valid_email("test email@couchers.org")
    assert not is_valid_email(".testemail@couchers.org")
    assert not is_valid_email("testemail@couchersorg")
    assert not is_valid_email("b@xxb....blabla")
    # dot immediately before @ (the original bug)
    assert not is_valid_email("user.@example.com")
    # consecutive dots in local part
    assert not is_valid_email("user..name@example.com")


def test_is_valid_username() -> None:
    assert is_valid_username("user")
    assert is_valid_username("us")
    assert is_valid_username("us_er")
    assert is_valid_username("us_er1")
    assert not is_valid_username("us_")
    assert not is_valid_username("u")
    assert not is_valid_username("1us")
    assert not is_valid_username("User")


def test_is_valid_name() -> None:
    # Basics
    assert is_valid_name("ab")
    assert is_valid_name("a b")
    assert is_valid_name("Jean-Luc")

    # OK punctuation
    assert is_valid_name("King K. Rool")
    assert is_valid_name("Doe, John")
    assert is_valid_name("Alice & Bob")
    assert is_valid_name("Alice / Bob")
    assert is_valid_name("Alice | Bob")

    # Apostrophes and Quotes
    assert is_valid_name("O'Connor")
    assert is_valid_name("William “Bill” Clinton")
    assert is_valid_name("Sha’Nia Jenkins")

    # Other scripts
    assert is_valid_name("孙悟空")
    assert is_valid_name("Combining Diặcritics")
    assert is_valid_name("काव्य")  # Hindi combining diacritics
    assert is_valid_name("Meritxell Col·lell")  # Catalan middle dot
    assert is_valid_name("レオナルド・ディカプリオ")  # Japanese middle dot
    assert is_valid_name("Lanaʻi")  # Hawaiian ʻokina glottal stop

    # invalid: too short / too long
    assert not is_valid_name("a")
    assert not is_valid_name("a" * (VALID_NAME_MAX_LENGTH + 1))
    # invalid: only whitespace
    assert not is_valid_name("	")
    assert not is_valid_name("")
    assert not is_valid_name(" ")
    assert not is_valid_name("  ")
    # invalid: leading/trailing whitespace
    assert not is_valid_name(" leading whitespace")
    assert not is_valid_name("trailing whitespace ")
    assert not is_valid_name(" surrounding whitespace ")
    assert not is_valid_name(chr(0xA0) + "Anne")  # leading non-breaking space
    assert not is_valid_name("Anne" + chr(0xA0))  # trailing non-breaking space
    assert not is_valid_name("\n")
    # invalid: disallowed characters
    assert not is_valid_name("digits123")
    assert not is_valid_name("email@domain.com")
    assert not is_valid_name("Frosty the ☃️")
    assert not is_valid_name("exclamative!")
    assert not is_valid_name("interrogative?")
    assert not is_valid_name("under_score")
    assert not is_valid_name("(╯‵□′)╯︵┻━┻")


def test_parse_date() -> None:
    assert parse_date("2020-01-01") is not None
    assert parse_date("1900-01-01") is not None
    assert parse_date("2099-01-01") is not None
    assert not parse_date("2019-02-29")
    assert not parse_date("2019-22-01")
    assert not parse_date("2020-1-01")
    assert not parse_date("20-01-01")
    assert not parse_date("01-01-2020")
    assert not parse_date("2020/01/01")


def test_get_parent_node_at_location(testing_communities):
    with session_scope() as session:
        w_id = get_community_id(session, "Global")  # 0 to 100
        c1_id = get_community_id(session, "Country 1")  # 0 to 50
        c1r1_id = get_community_id(session, "Country 1, Region 1")  # 0 to 10
        c1r1c1_id = get_community_id(session, "Country 1, Region 1, City 1")  # 0 to 5
        c1r1c2_id = get_community_id(session, "Country 1, Region 1, City 2")  # 7 to 10
        c1r2_id = get_community_id(session, "Country 1, Region 2")  # 20 to 25
        c1r2c1_id = get_community_id(session, "Country 1, Region 2, City 1")  # 21 to 23
        c2_id = get_community_id(session, "Country 2")  # 52 to 100
        c2r1_id = get_community_id(session, "Country 2, Region 1")  # 52 to 71
        c2r1c1_id = get_community_id(session, "Country 2, Region 1, City 1")  # 53 to 70

        assert get_parent_node_at_location(session, create_1d_point(1)).id == c1r1c1_id  # type: ignore[union-attr]
        assert get_parent_node_at_location(session, create_1d_point(3)).id == c1r1c1_id  # type: ignore[union-attr]
        assert get_parent_node_at_location(session, create_1d_point(6)).id == c1r1_id  # type: ignore[union-attr]
        assert get_parent_node_at_location(session, create_1d_point(8)).id == c1r1c2_id  # type: ignore[union-attr]
        assert get_parent_node_at_location(session, create_1d_point(15)).id == c1_id  # type: ignore[union-attr]
        assert get_parent_node_at_location(session, create_1d_point(51)).id == w_id  # type: ignore[union-attr]


def test_get_parent_node_at_location_prefers_node_type_over_area(db):
    user, _ = generate_user()
    with session_scope() as session:
        world = create_community(session, 0, 100, "World", [user], [], None)
        country = create_community(session, 0, 60, "Country", [user], [], world)
        city = create_community(session, 0, 50, "City", [user], [], country)
        small_city = create_community(session, 41, 44, "Small City", [user], [], country)
        create_community(session, 40, 48, "Overlapping Region", [user], [], world)

        assert get_parent_node_at_location(session, create_1d_point(46)).id == city.id  # type: ignore[union-attr]
        assert get_parent_node_at_location(session, create_1d_point(42)).id == small_city.id  # type: ignore[union-attr]


def pg_dump() -> str:
    return subprocess.run(
        ["pg_dump", "-s", config.DATABASE_CONNECTION_STRING], stdout=subprocess.PIPE, encoding="ascii", check=True
    ).stdout


def sort_pg_dump_output(output: str) -> str:
    """Sorts the tables, functions and indices dumped by pg_dump in
    alphabetic order. Also sorts all lists enclosed with parentheses
    in alphabetic order.
    """
    # Temporary replace newline with another character for easier
    # pattern matching.
    s = output.replace("\n", "§")

    # Parameter lists are enclosed with parentheses and every entry
    # ends with a comma last on the line.
    s = re.sub(r" \(§(.*?)§\);", lambda m: " (§" + ",§".join(sorted(m.group(1).split(",§"))) + "§);", s)

    # The header for all objects (tables, functions, indices, etc.)
    # seems to all start with two dashes and a space. We don't care
    # which kind of object it is here.
    s = "§-- ".join(sorted(s.split("§-- ")))

    # Switch our temporary newline replacement to real newline.
    return s.replace("§", "\n")


def test_sort_pg_dump_output() -> None:
    assert sort_pg_dump_output(" (\nb,\nc,\na\n);\n") == " (\na,\nb,\nc\n);\n"


def strip_leading_whitespace(lines: list[str]) -> list[str]:
    return [s.lstrip() for s in lines]


@pytest.fixture
def migration_test_db(postgres_conn):
    """
    Points everything at a scratch database for the duration of the test.

    The schemas compared here should look like production's, and the test database doesn't: its
    column defaults bind mock.now() so the timewarp fixture can shift the clock. Building somewhere
    else keeps the mock out of both dumps and leaves the test database alone, which this test would
    otherwise destroy and have to rebuild.
    """
    migration_db_name = f"{TEST_DB_NAME}_migrations"
    postgres_conn.execute(text(f"DROP DATABASE IF EXISTS {migration_db_name} WITH (FORCE)"))
    postgres_conn.execute(text(f"CREATE DATABASE {migration_db_name}"))

    previous_dsn = config.DATABASE_CONNECTION_STRING
    config.DATABASE_CONNECTION_STRING = previous_dsn.rsplit("/", 1)[0] + "/" + migration_db_name
    # the cached engine still points at the test database, and clearing the cache would drop it
    # with its pooled connections still open
    _get_base_engine().dispose()
    _get_base_engine.cache_clear()
    try:
        yield
    finally:
        _get_base_engine().dispose()
        config.DATABASE_CONNECTION_STRING = previous_dsn
        _get_base_engine.cache_clear()
        postgres_conn.execute(text(f"DROP DATABASE IF EXISTS {migration_db_name} WITH (FORCE)"))


@pytest.mark.skipif(not pg_dump_is_available(), reason="Can't run migration tests without pg_dump")
def test_migrations(migration_test_db) -> None:
    """
    Compares the database schema built up from migrations with the
    schema built by models.py. Both scenarios are started from an
    empty database and dumped with pg_dump. Any unexplainable
    differences in the output are reported in unified diff format and
    fail the test.

    Note: this takes about 2 minutes in CI, because the real timezone_areas.sql file
    is used, and it's big. Locally, timezone_areas.sql-fake is used.
    """
    drop_database()
    # rebuild it with alembic migrations
    apply_migrations()

    with_migrations = pg_dump()

    drop_database()
    # create everything from the current models, not incrementally
    # through migrations
    create_schema_from_models()

    from_scratch = pg_dump()

    # Save the raw schemas to files for CI artifacts
    schema_output_dir = os.environ.get("TEST_SCHEMA_OUTPUT_DIR")
    if schema_output_dir:
        output_path = Path(schema_output_dir)
        output_path.mkdir(parents=True, exist_ok=True)
        (output_path / "schema_from_migrations.sql").write_text(with_migrations)
        (output_path / "schema_from_models.sql").write_text(from_scratch)

    def message(s: str) -> list[str]:
        s = sort_pg_dump_output(s)

        # filter out alembic tables
        s = "\n-- ".join(x for x in s.split("\n-- ") if not x.startswith("Name: alembic_"))

        # filter out \restrict and \unrestrict lines (Postgres 16+)
        s = "\n".join(
            line for line in s.splitlines() if not line.startswith("\\restrict") and not line.startswith("\\unrestrict")
        )

        return strip_leading_whitespace(s.splitlines())

    diff = "\n".join(
        difflib.unified_diff(message(with_migrations), message(from_scratch), fromfile="migrations", tofile="model")
    )
    print(diff)
    success = diff == ""
    assert success


def test_slugify(db):
    with session_scope() as session:
        assert session.execute(func.slugify("this is a test")).scalar_one() == "this-is-a-test"
        assert session.execute(func.slugify("this is ä test")).scalar_one() == "this-is-a-test"
        # nothing here gets converted to ascci by unaccent, so it should be empty
        assert session.execute(func.slugify("Создай группу своего города")).scalar_one() == "slug"
        assert session.execute(func.slugify("Detta är ett test!")).scalar_one() == "detta-ar-ett-test"
        assert session.execute(func.slugify("@#(*$&!@#")).scalar_one() == "slug"
        assert (
            session.execute(
                func.slugify("This has a lot ‒ at least relatively speaking ‒ of punctuation! :)")
            ).scalar_one()
            == "this-has-a-lot-at-least-relatively-speaking-of-punctuation"
        )
        assert (
            session.execute(func.slugify("Multiple - #@! - non-ascii chars")).scalar_one() == "multiple-non-ascii-chars"
        )
        assert session.execute(func.slugify("123")).scalar_one() == "123"
        assert (
            session.execute(
                func.slugify(
                    "A sentence that is over 64 chars long and where the last thing would be replaced by a dash"
                )
            ).scalar_one()
            == "a-sentence-that-is-over-64-chars-long-and-where-the-last-thing"
        )


def test_database_consistency_check(db) -> None:
    """The database consistency check should pass with valid user/gallery setup"""
    # Create a few users (which auto-creates their profile galleries)
    generate_user()
    generate_user()
    generate_user()

    # This should not raise any exceptions
    check_database_consistency(empty_pb2.Empty())

    # Now break consistency by removing a user's profile gallery
    with session_scope() as session:
        user = session.execute(select(User).where(User.deleted_at.is_(None)).limit(1)).scalar_one()
        user.profile_gallery_id = None

    # This should now raise an exception
    with pytest.raises(DatabaseInconsistencyError):
        check_database_consistency(empty_pb2.Empty())


def test_migration_ordinals() -> None:
    """
    Validates that all migration files use ordinal revision IDs and form a
    linear chain. Each migration NNNN must have:
      - revision = "NNNN"
      - down_revision = "NNNN-1" (or None for 0001)
      - filename starting with NNNN_
    """
    versions_dir = Path(__file__).parent.parent / "couchers" / "migrations" / "versions"

    migration_files = sorted(f for f in versions_dir.glob("*.py") if re.match(r"^\d{4}_", f.name))
    assert len(migration_files) > 0, f"No migration files found in {versions_dir}"

    errors = []
    prev_ordinal = None

    for path in migration_files:
        filename_match = re.match(r"^(\d{4})_", path.name)
        assert filename_match, f"Migration filename does not start with ordinal: {path.name}"
        file_ordinal = filename_match.group(1)

        content = path.read_text()

        rev_match = re.search(r'^revision\s*=\s*"([^"]+)"', content, re.MULTILINE)
        down_match = re.search(r"^down_revision\s*=\s*(None|\"([^\"]+)\")", content, re.MULTILINE)

        if not rev_match:
            errors.append(f"{path.name}: missing 'revision' variable")
            continue
        if not down_match:
            errors.append(f"{path.name}: missing 'down_revision' variable")
            continue

        revision = rev_match.group(1)
        down_revision = down_match.group(2)  # None if down_revision = None

        if revision != file_ordinal:
            errors.append(f'{path.name}: revision = "{revision}" does not match filename ordinal "{file_ordinal}"')

        if file_ordinal == "0001":
            if down_revision is not None:
                errors.append(f'{path.name}: first migration must have down_revision = None, got "{down_revision}"')
        else:
            expected_down = f"{int(file_ordinal) - 1:04d}"
            if down_revision != expected_down:
                errors.append(f'{path.name}: down_revision = "{down_revision}" but expected "{expected_down}"')

        # Check for gaps in the sequence
        expected_ordinal = f"{int(prev_ordinal) + 1:04d}" if prev_ordinal else "0001"
        if file_ordinal != expected_ordinal:
            errors.append(f"{path.name}: expected ordinal {expected_ordinal}, got {file_ordinal} (gap in sequence)")

        prev_ordinal = file_ordinal

    assert not errors, "Migration ordinal errors:\n" + "\n".join(f"  - {e}" for e in errors)
