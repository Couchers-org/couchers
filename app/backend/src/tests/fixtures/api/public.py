from contextlib import contextmanager
from typing import cast

import grpc
from google.protobuf import empty_pb2

from couchers.proto import public_pb2, public_pb2_grpc
from couchers.proto.google.api import httpbody_pb2
from couchers.servicers.public import Public
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _public_session(token: str | None):
    # Public APIs can be called without authentication.
    channel = FakeChannel(token)
    public_pb2_grpc.add_PublicServicer_to_server(Public(), cast(grpc.Server, channel))
    yield public_pb2_grpc.PublicStub(cast(grpc.Channel, channel))


def get_public_users(*, token: str | None = None) -> httpbody_pb2.HttpBody:
    with _public_session(token) as session:
        res: httpbody_pb2.HttpBody = session.GetPublicUsers(empty_pb2.Empty())
    return res


def get_public_user(*, token: str | None = None, user: str) -> public_pb2.GetPublicUserRes:
    with _public_session(token) as session:
        res: public_pb2.GetPublicUserRes = session.GetPublicUser(public_pb2.GetPublicUserReq(user=user))
    return res


def get_signup_page_info(*, token: str | None = None) -> public_pb2.GetSignupPageInfoRes:
    with _public_session(token) as session:
        res: public_pb2.GetSignupPageInfoRes = session.GetSignupPageInfo(empty_pb2.Empty())
    return res


def get_volunteers(*, token: str | None = None) -> public_pb2.GetVolunteersRes:
    with _public_session(token) as session:
        res: public_pb2.GetVolunteersRes = session.GetVolunteers(empty_pb2.Empty())
    return res


def get_donation_stats(*, token: str | None = None) -> public_pb2.GetDonationStatsRes:
    with _public_session(token) as session:
        res: public_pb2.GetDonationStatsRes = session.GetDonationStats(empty_pb2.Empty())
    return res
