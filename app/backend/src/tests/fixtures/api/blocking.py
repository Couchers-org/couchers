from contextlib import contextmanager
from typing import cast

import grpc
from google.protobuf import empty_pb2

from couchers.proto import blocking_pb2, blocking_pb2_grpc
from couchers.servicers.blocking import Blocking
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _blocking_session(token: str):
    channel = FakeChannel(token)
    blocking_pb2_grpc.add_BlockingServicer_to_server(Blocking(), cast(grpc.Server, channel))
    yield blocking_pb2_grpc.BlockingStub(cast(grpc.Channel, channel))


def block_user(*, token: str, username: str) -> None:
    with _blocking_session(token) as session:
        session.BlockUser(blocking_pb2.BlockUserReq(username=username))


def unblock_user(*, token: str, username: str) -> None:
    with _blocking_session(token) as session:
        session.UnblockUser(blocking_pb2.UnblockUserReq(username=username))


def get_blocked_users(*, token: str) -> blocking_pb2.GetBlockedUsersRes:
    with _blocking_session(token) as session:
        res: blocking_pb2.GetBlockedUsersRes = session.GetBlockedUsers(empty_pb2.Empty())
    return res
