from collections.abc import Sequence
from contextlib import contextmanager
from datetime import datetime
from typing import cast

import grpc

from couchers.proto import api_pb2, search_pb2, search_pb2_grpc
from couchers.servicers.search import Search
from tests.fixtures.api._params import bool_value, string_value, timestamp, uint32_value
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _search_session(token: str):
    channel = FakeChannel(token)
    search_pb2_grpc.add_SearchServicer_to_server(Search(), cast(grpc.Server, channel))
    yield search_pb2_grpc.SearchStub(cast(grpc.Channel, channel))


def search(
    *,
    token: str,
    query: str | None = None,
    include_users: bool = False,
    include_communities: bool = False,
    include_groups: bool = False,
    include_places: bool = False,
    include_guides: bool = False,
    include_events: bool = False,
    title_only: bool = False,
    page_size: int | None = None,
    page_token: str | None = None,
) -> search_pb2.SearchRes:
    with _search_session(token) as session:
        res: search_pb2.SearchRes = session.Search(
            search_pb2.SearchReq(
                query=query,
                include_users=include_users,
                include_communities=include_communities,
                include_groups=include_groups,
                include_places=include_places,
                include_guides=include_guides,
                include_events=include_events,
                title_only=title_only,
                page_size=page_size,
                page_token=page_token,
            )
        )
    return res


def user_search_v2(
    *,
    token: str,
    exactly_user_ids: Sequence[int] | None = None,
    query: str | None = None,
    # At most one of the search_in_* arguments may be set.
    search_in_area: search_pb2.Area | None = None,
    search_in_community_id: int | None = None,
    search_in_rectangle: search_pb2.RectArea | None = None,
    hosting_status_filter: Sequence[api_pb2.HostingStatus.ValueType] | None = None,
    meetup_status_filter: Sequence[api_pb2.MeetupStatus.ValueType] | None = None,
    language_ability_filter: Sequence[api_pb2.LanguageAbility] | None = None,
    only_with_references: bool = False,
    only_with_strong_verification: bool = False,
    age_min: int | None = None,
    age_max: int | None = None,
    has_pets: bool | None = None,
    accepts_pets: bool | None = None,
    profile_completed: bool | None = None,
    same_gender_only: bool = False,
    page_size: int | None = None,
    page_token: str | None = None,
) -> search_pb2.UserSearchV2Res:
    with _search_session(token) as session:
        res: search_pb2.UserSearchV2Res = session.UserSearchV2(
            search_pb2.UserSearchReq(
                exactly_user_ids=exactly_user_ids,
                query=string_value(query),
                search_in_area=search_in_area,
                search_in_community_id=search_in_community_id,
                search_in_rectangle=search_in_rectangle,
                hosting_status_filter=hosting_status_filter,
                meetup_status_filter=meetup_status_filter,
                language_ability_filter=language_ability_filter,
                only_with_references=only_with_references,
                only_with_strong_verification=only_with_strong_verification,
                age_min=uint32_value(age_min),
                age_max=uint32_value(age_max),
                has_pets=bool_value(has_pets),
                accepts_pets=bool_value(accepts_pets),
                profile_completed=bool_value(profile_completed),
                same_gender_only=same_gender_only,
                page_size=page_size,
                page_token=page_token,
            )
        )
    return res


def event_search(
    *,
    token: str,
    past: bool = False,
    query: str | None = None,
    query_title_only: bool = False,
    subscribed: bool = False,
    attending: bool = False,
    organizing: bool = False,
    my_communities: bool = False,
    exclude_attending: bool = False,
    # At most one of the search_in_* arguments may be set.
    search_in_area: search_pb2.Area | None = None,
    search_in_rectangle: search_pb2.RectArea | None = None,
    after: datetime | None = None,
    before: datetime | None = None,
    page_size: int | None = None,
    # At most one of page_token and page_number may be set.
    page_token: str | None = None,
    page_number: int | None = None,
) -> search_pb2.EventSearchRes:
    with _search_session(token) as session:
        res: search_pb2.EventSearchRes = session.EventSearch(
            search_pb2.EventSearchReq(
                past=past,
                query=string_value(query),
                query_title_only=query_title_only,
                subscribed=subscribed,
                attending=attending,
                organizing=organizing,
                my_communities=my_communities,
                exclude_attending=exclude_attending,
                search_in_area=search_in_area,
                search_in_rectangle=search_in_rectangle,
                after=timestamp(after),
                before=timestamp(before),
                page_size=page_size,
                page_token=page_token,
                page_number=page_number,
            )
        )
    return res
