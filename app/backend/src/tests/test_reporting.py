import grpc
from sqlalchemy import select

from couchers.db import session_scope
from couchers.models import ContentReport
from tests.fixtures.api import reporting as reporting_api
from tests.fixtures.db import generate_user
from tests.fixtures.rpc_errors import expect_rpc_error


def test_reporting(db):
    reporter_user, reporter_token = generate_user()
    reported_user, reported_token = generate_user()

    reporting_api.report(
        token=reporter_token,
        reason="spam",
        description="I think this is spam and does not belong on couchers",
        content_ref="comment/123",
        author_user=reported_user.username,
        user_agent="n/a",
        page="https://couchers.org/comment/123",
    )

    with session_scope() as session:
        entries = session.execute(select(ContentReport)).scalars().all()

        assert len(entries) == 1

        assert entries[0].reporting_user_id == reporter_user.id
        assert entries[0].reason == "spam"
        assert entries[0].description == "I think this is spam and does not belong on couchers"
        assert entries[0].content_ref == "comment/123"
        assert entries[0].author_user_id == reported_user.id
        assert entries[0].user_agent == "n/a"
        assert entries[0].page == "https://couchers.org/comment/123"

    # Test that reporting nonexisting user fails

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Couldn't find that user."):
        reporting_api.report(
            token=reporter_token,
            author_user="impossible username",
        )
