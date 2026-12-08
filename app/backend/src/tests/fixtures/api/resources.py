from contextlib import contextmanager
from typing import cast

import grpc
from google.protobuf import empty_pb2

from couchers.proto import resources_pb2, resources_pb2_grpc
from couchers.servicers.resources import Resources
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _resources_session(locale: str | None):
    channel = FakeChannel(locale=locale)
    resources_pb2_grpc.add_ResourcesServicer_to_server(Resources(), cast(grpc.Server, channel))
    yield resources_pb2_grpc.ResourcesStub(cast(grpc.Channel, channel))


def get_terms_of_service(*, locale: str | None = None) -> resources_pb2.GetTermsOfServiceRes:
    with _resources_session(locale) as session:
        res: resources_pb2.GetTermsOfServiceRes = session.GetTermsOfService(empty_pb2.Empty())
    return res


def get_community_guidelines(*, locale: str | None = None) -> resources_pb2.GetCommunityGuidelinesRes:
    with _resources_session(locale) as session:
        res: resources_pb2.GetCommunityGuidelinesRes = session.GetCommunityGuidelines(empty_pb2.Empty())
    return res


def get_regions(*, locale: str | None = None) -> resources_pb2.GetRegionsRes:
    with _resources_session(locale) as session:
        res: resources_pb2.GetRegionsRes = session.GetRegions(empty_pb2.Empty())
    return res


def get_languages(*, locale: str | None = None) -> resources_pb2.GetLanguagesRes:
    with _resources_session(locale) as session:
        res: resources_pb2.GetLanguagesRes = session.GetLanguages(empty_pb2.Empty())
    return res


def get_badges(*, locale: str | None = None) -> resources_pb2.GetBadgesRes:
    with _resources_session(locale) as session:
        res: resources_pb2.GetBadgesRes = session.GetBadges(empty_pb2.Empty())
    return res
