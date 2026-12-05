from contextlib import contextmanager
from typing import cast

import grpc
from google.protobuf import wrappers_pb2

from couchers.proto import pages_pb2, pages_pb2_grpc
from couchers.servicers.pages import Pages
from tests.fixtures.sessions import FakeChannel

# Neutral default location. Locations are (lat, lng) tuples.
PAGE_LOCATION_DEFAULT = (1.0, 1.0)


def _string_value(value: str | None) -> wrappers_pb2.StringValue | None:
    return wrappers_pb2.StringValue(value=value) if value is not None else None


def _coordinate(location: tuple[float, float] | None) -> pages_pb2.Coordinate | None:
    return pages_pb2.Coordinate(lat=location[0], lng=location[1]) if location is not None else None


@contextmanager
def _pages_session(token: str):
    channel = FakeChannel(token)
    pages_pb2_grpc.add_PagesServicer_to_server(Pages(), cast(grpc.Server, channel))
    yield pages_pb2_grpc.PagesStub(cast(grpc.Channel, channel))


def create_place(
    *,
    token: str,
    title: str | None = "test title",
    content: str | None = "test content",
    photo_key: str | None = None,
    address: str | None = "test address",
    location: tuple[float, float] | None = PAGE_LOCATION_DEFAULT,
) -> pages_pb2.Page:
    with _pages_session(token) as session:
        page: pages_pb2.Page = session.CreatePlace(
            pages_pb2.CreatePlaceReq(
                title=title,
                content=content,
                photo_key=photo_key,
                address=address,
                location=_coordinate(location),
            )
        )
    return page


def create_guide(
    *,
    token: str,
    parent_community_id: int | None,
    title: str | None = "test title",
    content: str | None = "test content",
    photo_key: str | None = None,
    # Guides take either both an address and a location, or neither.
    address: str | None = None,
    location: tuple[float, float] | None = None,
) -> pages_pb2.Page:
    with _pages_session(token) as session:
        page: pages_pb2.Page = session.CreateGuide(
            pages_pb2.CreateGuideReq(
                title=title,
                content=content,
                photo_key=photo_key,
                parent_community_id=parent_community_id,
                address=address,
                location=_coordinate(location),
            )
        )
    return page


def get_page(*, token: str, page_id: int) -> pages_pb2.Page:
    with _pages_session(token) as session:
        page: pages_pb2.Page = session.GetPage(pages_pb2.GetPageReq(page_id=page_id))
    return page


def update_page(
    *,
    token: str,
    page_id: int,
    # None leaves the field unchanged.
    title: str | None = None,
    content: str | None = None,
    photo_key: str | None = None,
    address: str | None = None,
    location: tuple[float, float] | None = None,
) -> pages_pb2.Page:
    with _pages_session(token) as session:
        page: pages_pb2.Page = session.UpdatePage(
            pages_pb2.UpdatePageReq(
                page_id=page_id,
                title=_string_value(title),
                content=_string_value(content),
                photo_key=_string_value(photo_key),
                address=_string_value(address),
                location=_coordinate(location),
            )
        )
    return page


def transfer_page(
    *,
    token: str,
    page_id: int,
    # Exactly one of these should be set.
    new_owner_community_id: int | None = None,
    new_owner_group_id: int | None = None,
) -> pages_pb2.Page:
    with _pages_session(token) as session:
        page: pages_pb2.Page = session.TransferPage(
            pages_pb2.TransferPageReq(
                page_id=page_id,
                new_owner_community_id=new_owner_community_id,
                new_owner_group_id=new_owner_group_id,
            )
        )
    return page


def list_user_places(*, token: str, user_id: int | None = None) -> pages_pb2.ListUserPlacesRes:
    """Lists the places of the given user, or of the calling user if None."""
    with _pages_session(token) as session:
        res: pages_pb2.ListUserPlacesRes = session.ListUserPlaces(pages_pb2.ListUserPlacesReq(user_id=user_id))
    return res


def list_user_guides(*, token: str, user_id: int | None = None) -> pages_pb2.ListUserGuidesRes:
    """Lists the guides of the given user, or of the calling user if None."""
    with _pages_session(token) as session:
        res: pages_pb2.ListUserGuidesRes = session.ListUserGuides(pages_pb2.ListUserGuidesReq(user_id=user_id))
    return res
