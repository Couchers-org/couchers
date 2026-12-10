from contextlib import contextmanager
from typing import cast

import grpc
from google.protobuf import empty_pb2

from couchers.proto import year_recap_pb2, year_recap_pb2_grpc
from couchers.servicers.year_recap import Recap
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _recap_session(token: str):
    channel = FakeChannel(token)
    year_recap_pb2_grpc.add_RecapServicer_to_server(Recap(), cast(grpc.Server, channel))
    yield year_recap_pb2_grpc.RecapStub(cast(grpc.Channel, channel))


def get_year_recap(token: str) -> year_recap_pb2.YearRecap:
    with _recap_session(token) as session:
        recap: year_recap_pb2.YearRecap = session.GetYearRecap(empty_pb2.Empty())
    return recap
