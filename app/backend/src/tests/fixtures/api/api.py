# TODO: add typed helpers here for the rest of the API servicer, and move test_api.py from api_session to them
from contextlib import contextmanager
from typing import cast

import grpc

from couchers.proto import api_pb2, api_pb2_grpc
from couchers.servicers.api import API
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _api_session(token: str):
    channel = FakeChannel(token)
    api_pb2_grpc.add_APIServicer_to_server(API(), cast(grpc.Server, channel))
    yield api_pb2_grpc.APIStub(cast(grpc.Channel, channel))


def get_user(*, token: str, user: str) -> api_pb2.User:
    with _api_session(token) as session:
        res: api_pb2.User = session.GetUser(api_pb2.GetUserReq(user=user))
    return res


def get_lite_user(*, token: str, user: str) -> api_pb2.LiteUser:
    with _api_session(token) as session:
        res: api_pb2.LiteUser = session.GetLiteUser(api_pb2.GetLiteUserReq(user=user))
    return res
