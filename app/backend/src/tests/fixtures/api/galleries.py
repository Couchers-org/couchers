from contextlib import contextmanager
from typing import cast

import grpc

from couchers.proto import galleries_pb2, galleries_pb2_grpc
from couchers.servicers.galleries import Galleries
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _galleries_session(token: str):
    channel = FakeChannel(token)
    galleries_pb2_grpc.add_GalleriesServicer_to_server(Galleries(), cast(grpc.Server, channel))
    yield galleries_pb2_grpc.GalleriesStub(cast(grpc.Channel, channel))


def get_gallery(*, token: str, gallery_id: int) -> galleries_pb2.PhotoGallery:
    with _galleries_session(token) as session:
        res: galleries_pb2.PhotoGallery = session.GetGallery(galleries_pb2.GetGalleryReq(gallery_id=gallery_id))
    return res


def add_photo_to_gallery(
    *, token: str, gallery_id: int, upload_key: str, caption: str | None = None
) -> galleries_pb2.PhotoGallery:
    with _galleries_session(token) as session:
        res: galleries_pb2.PhotoGallery = session.AddPhotoToGallery(
            galleries_pb2.AddPhotoToGalleryReq(gallery_id=gallery_id, upload_key=upload_key, caption=caption)
        )
    return res


def remove_photo_from_gallery(*, token: str, gallery_id: int, item_id: int) -> galleries_pb2.PhotoGallery:
    with _galleries_session(token) as session:
        res: galleries_pb2.PhotoGallery = session.RemovePhotoFromGallery(
            galleries_pb2.RemovePhotoFromGalleryReq(gallery_id=gallery_id, item_id=item_id)
        )
    return res


def move_photo(*, token: str, gallery_id: int, item_id: int, after_item_id: int) -> galleries_pb2.PhotoGallery:
    """after_item_id is the item to place this one after, or 0 to move it to the first position."""
    with _galleries_session(token) as session:
        res: galleries_pb2.PhotoGallery = session.MovePhoto(
            galleries_pb2.MovePhotoReq(gallery_id=gallery_id, item_id=item_id, after_item_id=after_item_id)
        )
    return res


def update_photo_caption(*, token: str, gallery_id: int, item_id: int, caption: str) -> galleries_pb2.PhotoGallery:
    with _galleries_session(token) as session:
        res: galleries_pb2.PhotoGallery = session.UpdatePhotoCaption(
            galleries_pb2.UpdatePhotoCaptionReq(gallery_id=gallery_id, item_id=item_id, caption=caption)
        )
    return res


def get_gallery_edit_info(*, token: str, gallery_id: int) -> galleries_pb2.GetGalleryEditInfoRes:
    with _galleries_session(token) as session:
        res: galleries_pb2.GetGalleryEditInfoRes = session.GetGalleryEditInfo(
            galleries_pb2.GetGalleryEditInfoReq(gallery_id=gallery_id)
        )
    return res
