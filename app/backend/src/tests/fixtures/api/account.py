from contextlib import contextmanager
from typing import cast

import grpc
from google.protobuf import empty_pb2

from couchers.proto import account_pb2, account_pb2_grpc
from couchers.servicers.account import Account
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _account_session(token: str):
    channel = FakeChannel(token)
    account_pb2_grpc.add_AccountServicer_to_server(Account(), cast(grpc.Server, channel))
    yield account_pb2_grpc.AccountStub(cast(grpc.Channel, channel))


def get_account_info(*, token: str) -> account_pb2.GetAccountInfoRes:
    with _account_session(token) as session:
        res: account_pb2.GetAccountInfoRes = session.GetAccountInfo(empty_pb2.Empty())
    return res
