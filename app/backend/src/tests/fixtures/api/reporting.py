from contextlib import contextmanager
from typing import cast

import grpc

from couchers.proto import reporting_pb2, reporting_pb2_grpc
from couchers.servicers.reporting import Reporting
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _reporting_session(token: str):
    channel = FakeChannel(token)
    reporting_pb2_grpc.add_ReportingServicer_to_server(Reporting(), cast(grpc.Server, channel))
    yield reporting_pb2_grpc.ReportingStub(cast(grpc.Channel, channel))


def report(
    *,
    token: str,
    author_user: str,
    reason: str = "test reason",
    description: str = "test description",
    content_ref: str = "test content_ref",
    user_agent: str = "test user_agent",
    page: str = "test page",
) -> None:
    with _reporting_session(token) as session:
        session.Report(
            reporting_pb2.ReportReq(
                reason=reason,
                description=description,
                content_ref=content_ref,
                author_user=author_user,
                user_agent=user_agent,
                page=page,
            )
        )
