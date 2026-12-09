from contextlib import contextmanager
from typing import cast

import grpc
from google.protobuf import empty_pb2

from couchers.proto import gis_pb2_grpc
from couchers.proto.google.api import httpbody_pb2
from couchers.servicers.gis import GIS
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _gis_session(token: str):
    channel = FakeChannel(token)
    gis_pb2_grpc.add_GISServicer_to_server(GIS(), cast(grpc.Server, channel))
    yield gis_pb2_grpc.GISStub(cast(grpc.Channel, channel))


def get_users(*, token: str) -> httpbody_pb2.HttpBody:
    with _gis_session(token) as session:
        res: httpbody_pb2.HttpBody = session.GetUsers(empty_pb2.Empty())
    return res


def get_clustered_users(*, token: str) -> httpbody_pb2.HttpBody:
    with _gis_session(token) as session:
        res: httpbody_pb2.HttpBody = session.GetClusteredUsers(empty_pb2.Empty())
    return res
