from datetime import timedelta

import grpc

from couchers.crypto import random_hex
from couchers.db import session_scope
from couchers.models import (
    Cluster,
    ClusterRole,
    ClusterSubscription,
    Node,
    NodeType,
    Page,
    PageType,
    PageVersion,
    Thread,
    Upload,
)
from couchers.proto import pages_pb2
from couchers.utils import create_polygon_lat_lng, now, to_aware_datetime, to_multi
from tests.fixtures.api import pages as pages_api
from tests.fixtures.db import generate_user
from tests.fixtures.rpc_errors import expect_rpc_error
from tests.fixtures.timewarp import FrozenTimewarp
from tests.test_communities import create_community


def test_create_place_errors(db):
    user, token = generate_user()
    with session_scope() as session:
        create_community(session, 0, 2, "Root node", [user], [], None)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page title."):
        pages_api.create_place(token=token, title=None)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page text."):
        pages_api.create_place(token=token, content=None)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page address."):
        pages_api.create_place(token=token, address=None)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page geo-location."):
        pages_api.create_place(token=token, location=None)


def test_create_guide_errors(db):
    user, token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [user], [], None).id

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page title."):
        pages_api.create_guide(token=token, parent_community_id=c_id, title=None)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page text."):
        pages_api.create_guide(token=token, parent_community_id=c_id, content=None)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page parent."):
        pages_api.create_guide(token=token, parent_community_id=None)

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Community not found."):
        pages_api.create_guide(token=token, parent_community_id=9999)

    with expect_rpc_error(
        grpc.StatusCode.INVALID_ARGUMENT,
        "You need to either supply an address and location or neither for a guide.",
    ):
        pages_api.create_guide(token=token, parent_community_id=c_id, address="dummy address")

    with expect_rpc_error(
        grpc.StatusCode.INVALID_ARGUMENT,
        "You need to either supply an address and location or neither for a guide.",
    ):
        pages_api.create_guide(token=token, parent_community_id=c_id, location=(1, 1))


def test_create_page_place(db, frozen_timewarp):
    user, token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [user], [], None).id

    time_before = now()
    res = pages_api.create_place(
        token=token,
        title="dummy !#¤%&/-*' title",
        content="dummy content",
        address="dummy address",
        location=(1, 1),
    )

    assert res.title == "dummy !#¤%&/-*' title"
    assert res.type == pages_pb2.PAGE_TYPE_PLACE
    assert res.content == "dummy content"
    assert res.address == "dummy address"
    assert res.location.lat == 1
    assert res.location.lng == 1
    assert res.slug == "dummy-title"
    assert time_before <= to_aware_datetime(res.created) <= now()
    assert time_before <= to_aware_datetime(res.last_edited) <= now()
    assert res.last_editor_user_id == user.id
    assert res.creator_user_id == user.id
    assert res.owner_user_id == user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [user.id]
    assert res.can_edit
    assert res.can_moderate


def test_create_page_guide(db, frozen_timewarp):
    user, token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [user], [], None).id

    time_before = now()
    res = pages_api.create_guide(
        token=token,
        title="dummy title",
        content="dummy content",
        address="dummy address",
        location=(1, 1),
        parent_community_id=c_id,
    )

    assert res.title == "dummy title"
    assert res.type == pages_pb2.PAGE_TYPE_GUIDE
    assert res.content == "dummy content"
    assert res.address == "dummy address"
    assert res.location.lat == 1
    assert res.location.lng == 1
    assert res.slug == "dummy-title"
    assert time_before <= to_aware_datetime(res.created) <= now()
    assert time_before <= to_aware_datetime(res.last_edited) <= now()
    assert res.last_editor_user_id == user.id
    assert res.creator_user_id == user.id
    assert res.owner_user_id == user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [user.id]
    assert res.can_edit
    assert res.can_moderate

    time_before = now()
    res = pages_api.create_guide(
        token=token,
        title="dummy title",
        content="dummy content",
        parent_community_id=c_id,
    )

    assert res.title == "dummy title"
    assert res.type == pages_pb2.PAGE_TYPE_GUIDE
    assert res.content == "dummy content"
    assert not res.address
    assert not res.HasField("location")
    assert res.slug == "dummy-title"
    assert time_before <= to_aware_datetime(res.created) <= now()
    assert time_before <= to_aware_datetime(res.last_edited) <= now()
    assert res.last_editor_user_id == user.id
    assert res.creator_user_id == user.id
    assert res.owner_user_id == user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [user.id]
    assert res.can_edit
    assert res.can_moderate


def test_get_page(db, frozen_timewarp):
    creator_user, creator_token = generate_user()
    viewer_user, viewer_token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [creator_user], [], None).id

    time_before_create = now()
    page_id = pages_api.create_place(
        token=creator_token,
        title="dummy title",
        content="dummy content",
        address="dummy address",
        location=(1, 1),
    ).page_id

    time_before_get = now()
    res = pages_api.get_page(token=viewer_token, page_id=page_id)
    assert res.title == "dummy title"
    assert res.content == "dummy content"
    assert res.address == "dummy address"
    assert res.location.lat == 1
    assert res.location.lng == 1
    assert res.slug == "dummy-title"
    assert time_before_create <= to_aware_datetime(res.created) <= time_before_get
    assert time_before_create <= to_aware_datetime(res.last_edited) <= time_before_get
    assert res.last_editor_user_id == creator_user.id
    assert res.creator_user_id == creator_user.id
    assert res.owner_user_id == creator_user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [creator_user.id]
    assert not res.can_edit
    assert not res.can_moderate
    assert res.thread.thread_id > 0
    assert res.thread.num_responses == 0


def test_update_page(db, frozen_timewarp: FrozenTimewarp):
    user, token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [user], [], None).id

    time_before_create = now()
    page_id = pages_api.create_place(
        token=token,
        title="dummy title",
        content="dummy content",
        address="dummy address",
        location=(1, 1),
    ).page_id

    # the clock is stopped, so each edit needs the test to move it on for last_edited to change
    frozen_timewarp.advance(timedelta(minutes=1))
    time_before_update = now()
    pages_api.update_page(token=token, page_id=page_id, title="test title")

    time_before_get = now()
    res = pages_api.get_page(token=token, page_id=page_id)
    assert res.title == "test title"
    assert res.content == "dummy content"
    assert res.address == "dummy address"
    assert res.location.lat == 1
    assert res.location.lng == 1
    assert res.slug == "test-title"
    assert time_before_create <= to_aware_datetime(res.created) <= time_before_update
    assert time_before_update <= to_aware_datetime(res.last_edited) <= time_before_get
    assert to_aware_datetime(res.created) <= to_aware_datetime(res.last_edited)
    assert res.last_editor_user_id == user.id
    assert res.creator_user_id == user.id
    assert res.owner_user_id == user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [user.id]
    assert res.can_edit
    assert res.can_moderate

    frozen_timewarp.advance(timedelta(minutes=1))
    time_before_second_update = now()
    pages_api.update_page(token=token, page_id=page_id, content="test content")

    time_before_second_get = now()
    res = pages_api.get_page(token=token, page_id=page_id)
    assert res.title == "test title"
    assert res.content == "test content"
    assert res.address == "dummy address"
    assert res.location.lat == 1
    assert res.location.lng == 1
    assert res.slug == "test-title"
    assert time_before_create <= to_aware_datetime(res.created) <= time_before_update
    assert time_before_second_update <= to_aware_datetime(res.last_edited) <= time_before_second_get
    assert to_aware_datetime(res.created) <= to_aware_datetime(res.last_edited)
    assert res.last_editor_user_id == user.id
    assert res.creator_user_id == user.id
    assert res.owner_user_id == user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [user.id]
    assert res.can_edit
    assert res.can_moderate
    assert res.thread.thread_id > 0
    assert res.thread.num_responses == 0

    frozen_timewarp.advance(timedelta(minutes=1))
    time_before_third_update = now()
    pages_api.update_page(token=token, page_id=page_id, address="test address")

    time_before_third_get = now()
    res = pages_api.get_page(token=token, page_id=page_id)
    assert res.title == "test title"
    assert res.content == "test content"
    assert res.address == "test address"
    assert res.location.lat == 1
    assert res.location.lng == 1
    assert res.slug == "test-title"
    assert time_before_create <= to_aware_datetime(res.created) <= time_before_update
    assert time_before_third_update <= to_aware_datetime(res.last_edited) <= time_before_third_get
    assert to_aware_datetime(res.created) <= to_aware_datetime(res.last_edited)
    assert res.last_editor_user_id == user.id
    assert res.creator_user_id == user.id
    assert res.owner_user_id == user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [user.id]
    assert res.can_edit
    assert res.can_moderate
    assert res.thread.thread_id > 0
    assert res.thread.num_responses == 0

    frozen_timewarp.advance(timedelta(minutes=1))
    time_before_fourth_update = now()
    pages_api.update_page(token=token, page_id=page_id, location=(3, 1.222))

    time_before_fourth_get = now()
    res = pages_api.get_page(token=token, page_id=page_id)
    assert res.title == "test title"
    assert res.content == "test content"
    assert res.address == "test address"
    assert res.location.lat == 3
    assert res.location.lng == 1.222
    assert res.slug == "test-title"
    assert time_before_create <= to_aware_datetime(res.created) <= time_before_update
    assert time_before_fourth_update <= to_aware_datetime(res.last_edited) <= time_before_fourth_get
    assert to_aware_datetime(res.created) <= to_aware_datetime(res.last_edited)
    assert res.last_editor_user_id == user.id
    assert res.creator_user_id == user.id
    assert res.owner_user_id == user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [user.id]
    assert res.can_edit
    assert res.can_moderate
    assert res.thread.thread_id > 0
    assert res.thread.num_responses == 0


def test_owner_not_moderator(db):
    """
    You can be the owner of content yet not have moderation rights
    """
    moderator_user, moderator_token = generate_user()
    owner_user, owner_token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [moderator_user], [], None).id

    # owner_user makes page, is owner but not moderator, so can edit, not moderate
    res = pages_api.create_place(
        token=owner_token,
        title="dummy title",
        content="dummy content",
        address="dummy address",
        location=(1, 1),
    )
    assert res.title == "dummy title"
    assert res.content == "dummy content"
    assert res.address == "dummy address"
    assert res.location.lat == 1
    assert res.location.lng == 1
    assert res.slug == "dummy-title"
    assert res.last_editor_user_id == owner_user.id
    assert res.creator_user_id == owner_user.id
    assert res.owner_user_id == owner_user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [owner_user.id]
    assert res.can_edit
    assert not res.can_moderate

    page_id = res.page_id

    # moderator_user is not owner so can't edit but can moderate
    res = pages_api.get_page(token=moderator_token, page_id=page_id)
    assert res.title == "dummy title"
    assert res.content == "dummy content"
    assert res.address == "dummy address"
    assert res.location.lat == 1
    assert res.location.lng == 1
    assert res.slug == "dummy-title"
    assert res.last_editor_user_id == owner_user.id
    assert res.creator_user_id == owner_user.id
    assert res.owner_user_id == owner_user.id
    assert not res.owner_community_id
    assert not res.owner_group_id
    assert res.editor_user_ids == [owner_user.id]
    assert res.can_edit
    assert res.can_moderate
    assert res.thread.thread_id > 0
    assert res.thread.num_responses == 0


def test_update_page_errors(db):
    user, token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [user], [], None).id

    page_id = pages_api.create_place(token=token).page_id

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page title."):
        pages_api.update_page(token=token, page_id=page_id, title="")

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page text."):
        pages_api.update_page(token=token, page_id=page_id, content="")

    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Missing page address."):
        pages_api.update_page(token=token, page_id=page_id, address="")


def test_page_transfer(db):
    # transfers the pages
    owner_user, owner_token = generate_user()
    # admin of the community/group
    admin_user, admin_token = generate_user()
    # member of the community/group, shouldn't ever have edit access to anything
    member_user, member_token = generate_user()
    with session_scope() as session:
        # create a community
        node = Node(
            geom=to_multi(create_polygon_lat_lng([[0, 0], [0, 2], [2, 2], [2, 0], [0, 0]])), node_type=NodeType.world
        )
        session.add(node)
        session.flush()
        community_cluster = Cluster(
            name="Testing Community",
            description="Description for testing community",
            parent_node_id=node.id,
            is_official_cluster=True,
        )
        session.add(community_cluster)
        session.flush()
        thread = Thread()
        session.add(thread)
        session.flush()
        main_page = Page(
            parent_node_id=community_cluster.parent_node_id,
            creator_user_id=admin_user.id,
            owner_cluster_id=community_cluster.id,
            type=PageType.main_page,
            thread_id=thread.id,
        )
        session.add(main_page)
        session.flush()
        session.add(
            PageVersion(
                page_id=main_page.id,
                editor_user_id=admin_user.id,
                title="Main page for the testing community",
                content="Empty.",
            )
        )
        community_cluster.cluster_subscriptions.append(
            ClusterSubscription(
                user_id=admin_user.id,
                cluster_id=community_cluster.id,
                role=ClusterRole.admin,
            )
        )
        community_cluster.cluster_subscriptions.append(
            ClusterSubscription(
                user_id=member_user.id,
                cluster_id=community_cluster.id,
                role=ClusterRole.member,
            )
        )

        # create a group
        group_cluster = Cluster(
            name="Testing Group",
            description="Description for testing group",
            parent_node_id=node.id,
        )
        session.add(group_cluster)
        session.flush()
        thread = Thread()
        session.add(thread)
        session.flush()
        main_page = Page(
            parent_node_id=group_cluster.parent_node_id,
            creator_user_id=admin_user.id,
            owner_cluster_id=group_cluster.id,
            type=PageType.main_page,
            thread_id=thread.id,
        )
        session.add(main_page)
        session.flush()
        session.add(
            PageVersion(
                page_id=main_page.id,
                editor_user_id=admin_user.id,
                title="Main page for the testing community",
                content="Empty.",
            )
        )
        group_cluster.cluster_subscriptions.append(
            ClusterSubscription(
                user_id=admin_user.id,
                cluster_id=group_cluster.id,
                role=ClusterRole.admin,
            )
        )
        group_cluster.cluster_subscriptions.append(
            ClusterSubscription(
                user_id=member_user.id,
                cluster_id=group_cluster.id,
                role=ClusterRole.member,
            )
        )
        session.flush()

        community_id = node.id
        community_cluster_id = community_cluster.id
        group_id = group_cluster.id

    def assert_admin_can_edit_and_moderate(page_id: int) -> None:
        page = pages_api.get_page(token=admin_token, page_id=page_id)
        assert page.can_edit
        assert page.can_moderate

    def assert_member_cannot_edit_or_moderate(page_id: int) -> None:
        page = pages_api.get_page(token=member_token, page_id=page_id)
        assert not page.can_edit
        assert not page.can_moderate

    # transfer should work fine to a community
    page1 = pages_api.create_place(token=owner_token)
    assert page1.owner_user_id == owner_user.id
    assert page1.can_edit
    assert not page1.can_moderate

    assert_admin_can_edit_and_moderate(page1.page_id)
    assert_member_cannot_edit_or_moderate(page1.page_id)

    page1 = pages_api.transfer_page(token=owner_token, page_id=page1.page_id, new_owner_community_id=community_id)
    assert page1.owner_community_id == community_id
    assert not page1.can_edit
    assert not page1.can_moderate

    assert_admin_can_edit_and_moderate(page1.page_id)
    assert_member_cannot_edit_or_moderate(page1.page_id)

    # now we're no longer the owner, can't transfer
    page1 = pages_api.get_page(token=owner_token, page_id=page1.page_id)
    with expect_rpc_error(grpc.StatusCode.PERMISSION_DENIED, "You're not allowed to transfer that page."):
        pages_api.transfer_page(token=owner_token, page_id=page1.page_id, new_owner_group_id=group_id)
    page1 = pages_api.get_page(token=owner_token, page_id=page1.page_id)
    assert page1.owner_community_id == community_id
    assert not page1.can_edit
    assert not page1.can_moderate

    assert_admin_can_edit_and_moderate(page1.page_id)
    assert_member_cannot_edit_or_moderate(page1.page_id)

    # try a new page, just for fun
    page2 = pages_api.create_place(token=owner_token)
    assert page2.owner_user_id == owner_user.id

    page2 = pages_api.transfer_page(token=owner_token, page_id=page2.page_id, new_owner_community_id=community_id)
    assert page2.owner_community_id == community_id

    assert_admin_can_edit_and_moderate(page2.page_id)
    assert_member_cannot_edit_or_moderate(page2.page_id)

    # can't transfer a page to an official cluster, only through community
    page3 = pages_api.create_place(token=owner_token)
    assert page3.owner_user_id == owner_user.id

    with expect_rpc_error(grpc.StatusCode.NOT_FOUND, "Group or community not found."):
        pages_api.transfer_page(token=owner_token, page_id=page3.page_id, new_owner_community_id=community_cluster_id)
    page3 = pages_api.get_page(token=owner_token, page_id=page3.page_id)
    assert page3.owner_user_id == owner_user.id

    # can transfer to group
    page4 = pages_api.create_place(token=owner_token)
    assert page4.owner_user_id == owner_user.id
    assert page4.can_edit
    assert not page4.can_moderate

    assert_admin_can_edit_and_moderate(page4.page_id)
    assert_member_cannot_edit_or_moderate(page4.page_id)

    page4 = pages_api.transfer_page(token=owner_token, page_id=page4.page_id, new_owner_group_id=group_id)
    assert page4.owner_group_id == group_id
    assert not page4.can_edit
    assert not page4.can_moderate

    assert_admin_can_edit_and_moderate(page4.page_id)
    assert_member_cannot_edit_or_moderate(page4.page_id)

    # now we're no longer the owner, can't transfer
    with expect_rpc_error(grpc.StatusCode.PERMISSION_DENIED, "You're not allowed to transfer that page."):
        pages_api.transfer_page(token=owner_token, page_id=page4.page_id, new_owner_community_id=community_id)
    page4 = pages_api.get_page(token=owner_token, page_id=page4.page_id)
    assert page4.owner_group_id == group_id


def test_page_photo(db):
    user, token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [user], [], None).id

    key1 = random_hex(32)
    filename1 = random_hex(32)

    with session_scope() as session:
        session.add(
            Upload(
                key=key1,
                filename=filename1,
                creator_user_id=user.id,
            )
        )

    res = pages_api.create_place(token=token, photo_key=key1)

    assert filename1 in res.photo_url

    # can't create with non-existent photo
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Photo not found."):
        pages_api.create_place(token=token, photo_key="nonexisten")

    # can create page with no photo
    res = pages_api.create_place(token=token)

    assert res.photo_url == ""

    page_id = res.page_id

    # can't set it to non-existent stuff
    with expect_rpc_error(grpc.StatusCode.INVALID_ARGUMENT, "Photo not found."):
        pages_api.update_page(token=token, page_id=page_id, photo_key="non-existent id")

    key2 = random_hex(32)
    filename2 = random_hex(32)

    with session_scope() as session:
        session.add(
            Upload(
                key=key2,
                filename=filename2,
                creator_user_id=user.id,
            )
        )

    res = pages_api.update_page(token=token, page_id=page_id, photo_key=key2)

    assert filename2 in res.photo_url

    # can unset it

    res = pages_api.update_page(token=token, page_id=page_id, photo_key="")

    assert res.photo_url == ""


def test_list_user_places(db):
    user, token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [user], [], None).id

    place1_id = pages_api.create_place(token=token, title="dummy title").page_id
    place2_id = pages_api.create_place(token=token, title="dummy title 2").page_id

    res = pages_api.list_user_places(token=token)
    assert [p.page_id for p in res.places] == [place1_id, place2_id]


def test_list_other_user_places(db):
    owner_user, owner_token = generate_user()
    viewer_user, viewer_token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [owner_user], [], None).id

    place1_id = pages_api.create_place(token=owner_token, title="dummy title").page_id
    place2_id = pages_api.create_place(token=owner_token, title="dummy title 2").page_id

    res = pages_api.list_user_places(token=viewer_token, user_id=owner_user.id)
    assert [p.page_id for p in res.places] == [place1_id, place2_id]


def test_list_user_guides(db):
    user, token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [user], [], None).id

    guide1_id = pages_api.create_guide(token=token, parent_community_id=c_id, title="dummy title").page_id
    guide2_id = pages_api.create_guide(token=token, parent_community_id=c_id, title="dummy title 2").page_id

    res = pages_api.list_user_guides(token=token)
    assert [p.page_id for p in res.guides] == [guide1_id, guide2_id]


def test_list_other_user_guides(db):
    owner_user, owner_token = generate_user()
    viewer_user, viewer_token = generate_user()
    with session_scope() as session:
        c_id = create_community(session, 0, 2, "Root node", [owner_user], [], None).id

    guide1_id = pages_api.create_guide(token=owner_token, parent_community_id=c_id, title="dummy title").page_id
    guide2_id = pages_api.create_guide(token=owner_token, parent_community_id=c_id, title="dummy title 2").page_id

    res = pages_api.list_user_guides(token=viewer_token, user_id=owner_user.id)
    assert [p.page_id for p in res.guides] == [guide1_id, guide2_id]
