"""
Year recaps are worked out outside this service and saved with Editor.SaveYearRecaps. This serves them.
"""

from datetime import UTC, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from couchers.constants import YEAR_RECAP_END_DATE
from couchers.context import CouchersContext
from couchers.models import HostRequestStatus, Node, YearRecapSnapshot
from couchers.proto import year_recap_pb2

STAY_STATUSES = [HostRequestStatus.accepted, HostRequestStatus.confirmed]
# GrowthBook: a list of community IDs kept off city cards, nearby cities and leaderboards, along with everywhere in them
EXCLUDED_PLACES_FLAG = "couchers_year_recap_excluded_places"
LEADERBOARD_SIZE = 10
MAX_HOSTS_SAY_YES = 3


def recap_year() -> int:
    return YEAR_RECAP_END_DATE.year


def recap_period_end() -> datetime:
    """When counting stops: the end of YEAR_RECAP_END_DATE (UTC)"""
    return datetime.combine(YEAR_RECAP_END_DATE + timedelta(days=1), time(), UTC)


def saved_recap(session: Session, user_id: int, year: int) -> year_recap_pb2.YearRecap | None:
    data = session.execute(
        select(YearRecapSnapshot.data).where(YearRecapSnapshot.user_id == user_id).where(YearRecapSnapshot.year == year)
    ).scalar_one_or_none()
    return year_recap_pb2.YearRecap.FromString(data) if data is not None else None


def _excluded_communities(session: Session, context: CouchersContext, community_ids: set[int]) -> set[int]:
    """Which of the communities are on the exclude list, or in a place on it"""
    excluded = {int(node_id) for node_id in context.get_object_value(EXCLUDED_PLACES_FLAG, list[int | str]())}
    if not excluded or not community_ids:
        return set()
    ancestors = (
        select(Node.id.label("community_id"), Node.id.label("node_id"), Node.parent_node_id.label("parent_id"))
        .where(Node.id.in_(community_ids))
        .cte(recursive=True)
    )
    parent = aliased(Node)
    ancestors = ancestors.union_all(
        select(ancestors.c.community_id, parent.id, parent.parent_node_id).join(
            parent, parent.id == ancestors.c.parent_id
        )
    )
    return set(
        session.execute(select(ancestors.c.community_id).where(ancestors.c.node_id.in_(excluded)).distinct()).scalars()
    )


def without_excluded_places(
    session: Session, context: CouchersContext, recap: year_recap_pb2.YearRecap
) -> year_recap_pb2.YearRecap:
    """
    Takes places on the exclude list off the city card, nearby cities and leaderboards, and cuts those lists to size.
    Done when serving rather than when saving, so a change to the list applies straight away.
    """
    together = recap.together
    places = [
        recap.city_card.place,
        *(city.place for city in recap.hosts_say_yes),
        *(star.place for star in together.rising_stars),
        *together.most_active_discussions,
    ]
    excluded = _excluded_communities(session, context, {place.community_id for place in places})

    if recap.HasField("city_card") and recap.city_card.place.community_id in excluded:
        recap.ClearField("city_card")
    hosts_say_yes = [city for city in recap.hosts_say_yes if city.place.community_id not in excluded]
    del recap.hosts_say_yes[:]
    recap.hosts_say_yes.extend(hosts_say_yes[:MAX_HOSTS_SAY_YES])
    rising_stars = [star for star in together.rising_stars if star.place.community_id not in excluded]
    del together.rising_stars[:]
    together.rising_stars.extend(rising_stars[:LEADERBOARD_SIZE])
    discussions = [place for place in together.most_active_discussions if place.community_id not in excluded]
    del together.most_active_discussions[:]
    together.most_active_discussions.extend(discussions[:LEADERBOARD_SIZE])
    if recap.HasField("corner"):
        recap.corner.rising_star = any(
            star.place.community_id == recap.corner.place.community_id for star in together.rising_stars
        )
    return recap
