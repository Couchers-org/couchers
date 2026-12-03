"""
Works out a member's year recap. What each number and stamp means, and why, is in docs/year_recap.md.
"""

import functools
import math
import random
import re
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

from sqlalchemy import ColumnElement, ScalarSelect, Select, and_, exists, func, or_, select, union
from sqlalchemy.orm import InstrumentedAttribute, Session

from couchers.constants import YEAR_RECAP_END_DATE
from couchers.context import CouchersContext
from couchers.helpers.countries import country_for_point, timezone_for_geom
from couchers.materialized_views import UserResponseRate
from couchers.models import (
    AttendeeStatus,
    Cluster,
    ClusterSubscription,
    Comment,
    Conversation,
    Discussion,
    Event,
    EventLog,
    EventOccurrence,
    EventOccurrenceAttendee,
    EventOrganizer,
    FriendRelationship,
    FriendStatus,
    HostRequest,
    HostRequestStatus,
    InviteCode,
    LanguageAbility,
    Message,
    MessageType,
    Reference,
    Reply,
    User,
)
from couchers.models.base import Geom
from couchers.proto import account_pb2
from couchers.resources import get_reference_words
from couchers.sql import users_visible, where_moderated_content_visible, where_users_column_visible
from couchers.utils import date_to_api, now

STAY_STATUSES = [HostRequestStatus.accepted, HostRequestStatus.confirmed]
EARTH_RADIUS_KM = 6371.0
# stays this close count as the same city for Footsteps
FOOTSTEPS_RADIUS_METERS = 25_000
# never show a count of other members smaller than this
FOOTSTEPS_MIN_MEMBERS = 5
MAX_REFERENCE_WORDS = 5
# doing both is the special thing, so Karma Farmer beats Hotels Could Never and Sofa Tester at the same numbers
KARMA_FARMER_BONUS = 1.5
# personalities scoring within this of the best are close calls, picked between at random
CLOSE_CALL = 0.75
# members who joined, and requests, within this distance of a member's home count as "near you"
NEAR_YOU_RADIUS_METERS = 25_000
# hosted this many travellers in total to be a Couch Legend
COUCH_LEGEND_MIN_GUESTS = 30
# before anyone's first stay, for all-time numbers
BEGINNING_OF_TIME = date(2000, 1, 1)

Stamp = account_pb2.YearRecapStamp
Personality = account_pb2.YearRecapPersonality


@dataclass(frozen=True)
class _Stay:
    other_user_id: int
    city: str
    lat: float
    lng: float
    from_date: date
    to_date: date
    requested: date
    tzid: str | None

    @property
    def nights(self) -> int:
        return (self.to_date - self.from_date).days

    @property
    def days_requested_ahead(self) -> int:
        return (self.from_date - self.requested).days

    @property
    def country_code(self) -> str | None:
        return country_for_point(self.tzid, self.lat, self.lng)


@dataclass(frozen=True)
class _Messages:
    count: int
    after_midnight: int
    early_morning: int
    average_length: float


@dataclass(frozen=True)
class _YearFacts:
    """Everything the stamps and personality are worked out from"""

    user_id: int
    year: int
    joined: datetime
    birthdate: date
    home_lat: float
    has_pets: bool
    hosted: list[_Stay]
    surfed: list[_Stay]
    guest_countries: set[str]
    guest_languages: set[str]
    new_friends: int
    references_received: int
    members_invited: int
    messages: _Messages
    # one entry per event attended, the community it was in
    attended_event_communities: list[int]
    # one entry per event organized, how many other people went
    organized_event_attendees: list[int]
    discussions: int
    first_stay_ever: date | None
    requests_received: int
    response_rate: float
    # two thirds of requests were answered within this
    response_time_66p: timedelta | None


def recap_year() -> int:
    return YEAR_RECAP_END_DATE.year


def recap_period_end() -> datetime:
    """When counting stops: the end of YEAR_RECAP_END_DATE (UTC)"""
    return datetime.combine(YEAR_RECAP_END_DATE + timedelta(days=1), time(), UTC)


def _stay_bounds(year: int) -> tuple[date, date]:
    """Stays count for the whole year, including ones planned after the end date, as [start, end)"""
    return date(year, 1, 1), date(year + 1, 1, 1)


def _year_bounds(year: int) -> tuple[date, date]:
    """1 January to the end date, as [start, end)"""
    return date(year, 1, 1), min(date(year + 1, 1, 1), YEAR_RECAP_END_DATE + timedelta(days=1))


def _distance_km(a: _Stay, b: _Stay) -> float:
    lat1, lng1, lat2, lng2 = map(math.radians, (a.lat, a.lng, b.lat, b.lng))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def _birthday_in(year: int, birthdate: date) -> date:
    try:
        return birthdate.replace(year=year)
    except ValueError:
        # born on 29 February
        return date(year, 2, 28)


def _is_winter(month: int, *, northern: bool) -> bool:
    return month in (11, 12, 1, 2, 3) if northern else month in (5, 6, 7, 8, 9)


def _first_stay_per_city(stays: list[_Stay]) -> list[_Stay]:
    first: dict[str, _Stay] = {}
    for stay in stays:
        first.setdefault(stay.city.casefold(), stay)
    return list(first.values())


@functools.cache
def _word_patterns() -> list[tuple[str, re.Pattern[str]]]:
    # hyphens and spaces are treated alike, so "easy-going" also matches "easy going"
    return [
        (word, re.compile(rf"(?<!\w){re.escape(word.casefold().replace('-', ' '))}(?!\w)"))
        for word in get_reference_words()
    ]


def _stays(session: Session, context: CouchersContext, bounds: tuple[date, date], *, as_host: bool) -> list[_Stay]:
    """The member's stays starting in [start, end), including planned ones, as host or as surfer, in date order"""
    start, end = bounds
    me_column = HostRequest.host_user_id if as_host else HostRequest.surfer_user_id
    other_column = HostRequest.surfer_user_id if as_host else HostRequest.host_user_id
    query = (
        select(
            other_column,
            HostRequest.hosting_city,
            func.ST_Y(HostRequest.hosting_location),
            func.ST_X(HostRequest.hosting_location),
            HostRequest.from_date,
            HostRequest.to_date,
            Conversation.created,
            timezone_for_geom(HostRequest.hosting_location),
        )
        .join(Conversation, Conversation.id == HostRequest.conversation_id)
        .where(me_column == context.user_id)
        .where(HostRequest.status.in_(STAY_STATUSES))
        .where(HostRequest.from_date >= start)
        .where(HostRequest.from_date < end)
        .order_by(HostRequest.from_date)
    )
    query = where_users_column_visible(query, context, other_column)
    query = where_moderated_content_visible(query, context, HostRequest, is_list_operation=True)
    return [
        _Stay(
            other_user_id=other_user_id,
            city=city,
            lat=lat,
            lng=lng,
            from_date=from_date,
            to_date=to_date,
            requested=requested.date(),
            tzid=tzid,
        )
        for other_user_id, city, lat, lng, from_date, to_date, requested, tzid in session.execute(query).all()
    ]


def _others_stays_this_year(context: CouchersContext, year: int) -> list[ColumnElement[bool]]:
    """Conditions for other members' stays this year, for Footsteps. Only ever counted, never shown."""
    start, end = _stay_bounds(year)
    return [
        HostRequest.status.in_(STAY_STATUSES),
        HostRequest.from_date >= start,
        HostRequest.from_date < end,
        HostRequest.surfer_user_id != context.user_id,
    ]


def _near(stay: _Stay) -> ColumnElement[bool]:
    return func.ST_DWithin(
        func.geography(HostRequest.hosting_location),
        func.geography(func.ST_SetSRID(func.ST_MakePoint(stay.lng, stay.lat), 4326)),
        FOOTSTEPS_RADIUS_METERS,
    )


def _footsteps(
    session: Session, context: CouchersContext, year: int, surfed: list[_Stay]
) -> account_pb2.YearRecapFootsteps:
    others = _others_stays_this_year(context, year)
    cities = _first_stay_per_city(surfed)

    trailblazer_cities = [
        stay.city
        for stay in cities
        if not session.execute(
            select(exists().where(*others).where(HostRequest.from_date < stay.from_date).where(_near(stay)))
        ).scalar_one()
    ]

    cities_per_member: Counter[int] = Counter()
    if len(cities) >= 2:
        for stay in cities:
            cities_per_member.update(
                session.execute(select(HostRequest.surfer_user_id).where(*others).where(_near(stay)).distinct())
                .scalars()
                .all()
            )
    members_in_your_cities = sum(1 for count in cities_per_member.values() if count >= 2)

    first_stay_with_host: dict[int, date] = {}
    for stay in surfed:
        first_stay_with_host.setdefault(stay.other_user_id, stay.from_date)
    travellers_your_hosts_hosted = 0
    if first_stay_with_host:
        travellers_your_hosts_hosted = session.execute(
            select(func.count())
            .select_from(HostRequest)
            .where(*others)
            .where(
                or_(
                    *(
                        and_(HostRequest.host_user_id == host_id, HostRequest.from_date > stayed)
                        for host_id, stayed in first_stay_with_host.items()
                    )
                )
            )
        ).scalar_one()

    return account_pb2.YearRecapFootsteps(
        trailblazer_cities=trailblazer_cities,
        members_in_your_cities=members_in_your_cities if members_in_your_cities >= FOOTSTEPS_MIN_MEMBERS else 0,
        travellers_your_hosts_hosted=travellers_your_hosts_hosted,
    )


def _home_countries(session: Session, user_ids: set[int]) -> set[str]:
    """Countries of these members' current home locations"""
    if not user_ids:
        return set()
    rows = session.execute(
        select(timezone_for_geom(User.geom), func.ST_Y(User.geom), func.ST_X(User.geom)).where(User.id.in_(user_ids))
    ).all()
    return {code for tzid, lat, lng in rows if (code := country_for_point(tzid, lat, lng))}


def _languages(session: Session, user_ids: set[int]) -> set[str]:
    if not user_ids:
        return set()
    return set(
        session.execute(
            select(LanguageAbility.language_code).where(LanguageAbility.user_id.in_(user_ids)).distinct()
        ).scalars()
    )


def _friend_ids(session: Session, context: CouchersContext, *, accepted_in_year: int | None = None) -> set[int]:
    other_column = func.coalesce(
        func.nullif(FriendRelationship.from_user_id, context.user_id), FriendRelationship.to_user_id
    )
    query: Select[int] = (
        select(other_column)
        .where(
            or_(FriendRelationship.from_user_id == context.user_id, FriendRelationship.to_user_id == context.user_id)
        )
        .where(FriendRelationship.status == FriendStatus.accepted)
    )
    if accepted_in_year is not None:
        start, end = _year_bounds(accepted_in_year)
        query = query.where(FriendRelationship.time_responded >= start).where(FriendRelationship.time_responded < end)
    query = where_users_column_visible(query, context, other_column)
    return set(session.execute(query).scalars())


def _messages(session: Session, context: CouchersContext, year: int, timezone: str) -> _Messages:
    start, end = _year_bounds(year)
    hour = func.extract("hour", func.timezone(timezone, Message.time))
    count, after_midnight, early_morning, average_length = session.execute(
        select(
            func.count(),
            func.count().filter(hour < 5),
            func.count().filter(and_(hour >= 5, hour < 7)),
            func.coalesce(func.avg(func.length(Message.text)), 0),
        )
        .where(Message.author_id == context.user_id)
        .where(Message.message_type == MessageType.text)
        .where(Message.time >= start)
        .where(Message.time < end)
    ).one()
    return _Messages(
        count=count, after_midnight=after_midnight, early_morning=early_morning, average_length=float(average_length)
    )


def _occurrences_this_year(year: int) -> list[ColumnElement[bool]]:
    start, end = _year_bounds(year)
    return [
        ~EventOccurrence.is_deleted,
        ~EventOccurrence.is_cancelled,
        EventOccurrence.start_time >= start,
        EventOccurrence.start_time < end,
        EventOccurrence.start_time <= now(),
    ]


def _organized_event_attendees(session: Session, context: CouchersContext, year: int) -> list[int]:
    """For each event occurrence this year the member organized, how many other people went"""
    others_going = (
        select(func.count())
        .select_from(EventOccurrenceAttendee)
        .where(EventOccurrenceAttendee.occurrence_id == EventOccurrence.id)
        .where(EventOccurrenceAttendee.attendee_status == AttendeeStatus.going)
        .where(EventOccurrenceAttendee.user_id != context.user_id)
        .scalar_subquery()
    )
    query = (
        select(others_going)
        .select_from(EventOccurrence)
        .join(EventOrganizer, EventOrganizer.event_id == EventOccurrence.event_id)
        .where(EventOrganizer.user_id == context.user_id)
        .where(*_occurrences_this_year(year))
    )
    query = where_moderated_content_visible(query, context, EventOccurrence, is_list_operation=True)
    return list(session.execute(query).scalars())


def _attended_event_communities(session: Session, context: CouchersContext, year: int) -> list[int]:
    """For each event occurrence this year the member went to, the community it was in"""
    query = (
        select(Event.parent_node_id)
        .select_from(EventOccurrenceAttendee)
        .join(EventOccurrence, EventOccurrence.id == EventOccurrenceAttendee.occurrence_id)
        .join(Event, Event.id == EventOccurrence.event_id)
        .where(EventOccurrenceAttendee.user_id == context.user_id)
        .where(EventOccurrenceAttendee.attendee_status == AttendeeStatus.going)
        .where(*_occurrences_this_year(year))
    )
    query = where_moderated_content_visible(query, context, EventOccurrence, is_list_operation=True)
    return list(session.execute(query).scalars())


def _communities_joined(session: Session, context: CouchersContext, year: int) -> int:
    """Communities joined this year (from the event log, which starts on 6 Feb 2026) and still a member of"""
    start, end = _year_bounds(year)
    joined_community_ids = (
        select(EventLog.properties["community_id"].as_integer())
        .where(EventLog.user_id == context.user_id)
        .where(EventLog.event_type == "community.joined")
        .where(EventLog.occurred >= start)
        .where(EventLog.occurred < end)
    )
    return session.execute(
        select(func.count(func.distinct(Cluster.parent_node_id)))
        .select_from(ClusterSubscription)
        .join(Cluster, Cluster.id == ClusterSubscription.cluster_id)
        .where(ClusterSubscription.user_id == context.user_id)
        .where(Cluster.is_official_cluster)
        .where(Cluster.parent_node_id.in_(joined_community_ids))
    ).scalar_one()


def _discussions(session: Session, context: CouchersContext, year: int) -> int:
    """Discussions the member started, commented on or replied in this year"""
    start, end = _year_bounds(year)
    started = (
        select(Discussion.id)
        .where(Discussion.creator_user_id == context.user_id)
        .where(Discussion.created >= start)
        .where(Discussion.created < end)
    )
    commented = (
        select(Discussion.id)
        .join(Comment, Comment.thread_id == Discussion.thread_id)
        .where(Comment.author_user_id == context.user_id)
        .where(Comment.deleted.is_(None))
        .where(Comment.created >= start)
        .where(Comment.created < end)
    )
    replied = (
        select(Discussion.id)
        .join(Comment, Comment.thread_id == Discussion.thread_id)
        .join(Reply, Reply.comment_id == Comment.id)
        .where(Reply.author_user_id == context.user_id)
        .where(Reply.deleted.is_(None))
        .where(Reply.created >= start)
        .where(Reply.created < end)
    )
    queries = [
        where_moderated_content_visible(started, context, Discussion, is_list_operation=True),
        where_moderated_content_visible(commented, context, Comment, is_list_operation=True),
        where_moderated_content_visible(replied, context, Reply, is_list_operation=True),
    ]
    discussion_ids = union(*(query.where(Discussion.deleted.is_(None)) for query in queries)).subquery()
    return session.execute(select(func.count()).select_from(discussion_ids)).scalar_one()


def _received_references_query(context: CouchersContext, bounds: tuple[date, date]) -> Select[str]:
    start, end = bounds
    query = (
        select(Reference.text)
        .where(Reference.to_user_id == context.user_id)
        .where(Reference.time >= start)
        .where(Reference.time < end)
    )
    query = where_users_column_visible(query, context, Reference.from_user_id)
    return where_moderated_content_visible(query, context, Reference, is_list_operation=True)


def _reference_words(texts: list[str]) -> list[str]:
    """The positive words used in the most references, most first"""
    normalized = [text.casefold().replace("-", " ") for text in texts]
    counts = {
        word: count
        for word, pattern in _word_patterns()
        if (count := sum(1 for text in normalized if pattern.search(text)))
    }
    return sorted(counts, key=lambda word: (-counts[word], word))[:MAX_REFERENCE_WORDS]


def _members_invited(session: Session, context: CouchersContext, year: int) -> int:
    start, end = _year_bounds(year)
    query = (
        select(func.count())
        .select_from(User)
        .join(InviteCode, InviteCode.id == User.invite_code_id)
        .where(InviteCode.creator_user_id == context.user_id)
        .where(User.joined >= start)
        .where(User.joined < end)
        .where(users_visible(context))
    )
    return session.execute(query).scalar_one()


def _first_stay_ever(session: Session, context: CouchersContext) -> date | None:
    query = (
        select(func.min(HostRequest.from_date))
        .where(or_(HostRequest.host_user_id == context.user_id, HostRequest.surfer_user_id == context.user_id))
        .where(HostRequest.status.in_(STAY_STATUSES))
        .where(HostRequest.from_date < date(YEAR_RECAP_END_DATE.year + 1, 1, 1))
    )
    return session.execute(query).scalar_one()


def _together(session: Session, context: CouchersContext, year: int) -> account_pb2.YearRecapTogether:
    start, end = _year_bounds(year)
    stays_start, stays_end = _stay_bounds(year)
    members = session.execute(select(func.count()).select_from(User).where(users_visible(context))).scalar_one()
    new_members = session.execute(
        select(func.count())
        .select_from(User)
        .where(users_visible(context))
        .where(User.joined >= start)
        .where(User.joined < end)
    ).scalar_one()
    stays = session.execute(
        select(func.count())
        .select_from(HostRequest)
        .where(HostRequest.status.in_(STAY_STATUSES))
        .where(HostRequest.from_date >= stays_start)
        .where(HostRequest.from_date < stays_end)
    ).scalar_one()
    return account_pb2.YearRecapTogether(members=members, new_members=new_members, stays=stays)


def _stamps(facts: _YearFacts) -> list[account_pb2.YearRecapStamp.ValueType]:
    hosted, surfed, messages = facts.hosted, facts.surfed, facts.messages
    all_stays = hosted + surfed
    guests = {stay.other_user_id for stay in hosted}
    hosts = {stay.other_user_id for stay in surfed}
    weekend_starts = sum(1 for stay in all_stays if stay.from_date.weekday() in (4, 5))
    northern = facts.home_lat > 0

    earned = {
        Stamp.YEAR_RECAP_STAMP_LIFESAVER: sum(1 for stay in hosted if stay.days_requested_ahead <= 2) >= 3,
        Stamp.YEAR_RECAP_STAMP_WORLD_FROM_YOUR_COUCH: len(facts.guest_countries) >= 10,
        Stamp.YEAR_RECAP_STAMP_GIVE_AND_TAKE: len(guests) >= 5 and len(hosts) >= 5,
        Stamp.YEAR_RECAP_STAMP_BRIDGE_BUILDER: facts.members_invited >= 1,
        Stamp.YEAR_RECAP_STAMP_POLYGLOT_HOST: len(facts.guest_languages) >= 5,
        Stamp.YEAR_RECAP_STAMP_REFERENCE_ROYALTY: facts.references_received >= 10,
        Stamp.YEAR_RECAP_STAMP_NIGHT_OWL: messages.count >= 20 and messages.after_midnight * 4 >= messages.count,
        Stamp.YEAR_RECAP_STAMP_EARLY_BIRD: messages.count >= 20 and messages.early_morning * 4 >= messages.count,
        Stamp.YEAR_RECAP_STAMP_NOVELIST: messages.count >= 10 and messages.average_length >= 400,
        Stamp.YEAR_RECAP_STAMP_SPONTANEOUS: any(stay.days_requested_ahead <= 1 for stay in surfed),
        Stamp.YEAR_RECAP_STAMP_PLANNER: any(stay.days_requested_ahead >= 60 for stay in surfed),
        Stamp.YEAR_RECAP_STAMP_BASICALLY_A_ROOMMATE: any(stay.nights >= 7 for stay in all_stays),
        Stamp.YEAR_RECAP_STAMP_ONE_NIGHT_WONDER: sum(1 for stay in all_stays if stay.nights == 1) >= 3,
        Stamp.YEAR_RECAP_STAMP_WEEKEND_WARRIOR: len(all_stays) >= 3 and weekend_starts * 2 > len(all_stays),
        Stamp.YEAR_RECAP_STAMP_COUCH_BOOMERANG: any(
            count >= 2 for count in Counter(stay.other_user_id for stay in all_stays).values()
        ),
        Stamp.YEAR_RECAP_STAMP_HOLIDAY_HERO: any(stay.to_date >= date(facts.year, 12, 24) for stay in all_stays),
        Stamp.YEAR_RECAP_STAMP_TIME_ZONE_HOPPER: len({stay.tzid for stay in surfed if stay.tzid}) >= 3,
        Stamp.YEAR_RECAP_STAMP_COUCH_DEBUT: facts.first_stay_ever is not None
        and facts.first_stay_ever.year == facts.year,
        Stamp.YEAR_RECAP_STAMP_PARTY_STARTER: any(count >= 20 for count in facts.organized_event_attendees),
        Stamp.YEAR_RECAP_STAMP_SPEEDY_REPLIER: facts.requests_received >= 3
        and facts.response_time_66p is not None
        and facts.response_time_66p <= timedelta(hours=1),
        Stamp.YEAR_RECAP_STAMP_GHOST_BUSTER: facts.requests_received >= 5 and facts.response_rate >= 1,
        Stamp.YEAR_RECAP_STAMP_BIRTHDAY_ON_A_COUCH: any(
            stay.from_date <= _birthday_in(year, facts.birthdate) < stay.to_date
            for stay in all_stays
            for year in {stay.from_date.year, stay.to_date.year}
        ),
        Stamp.YEAR_RECAP_STAMP_SUN_CHASER: abs(facts.home_lat) >= 35
        and any(
            _is_winter(stay.from_date.month, northern=northern) and abs(stay.lat) <= abs(facts.home_lat) - 15
            for stay in surfed
        ),
        Stamp.YEAR_RECAP_STAMP_PET_COMMITTEE: facts.has_pets and len(hosted) >= 1,
        Stamp.YEAR_RECAP_STAMP_EVENT_TOURIST: len(set(facts.attended_event_communities)) >= 3,
    }
    return [stamp for stamp, is_earned in earned.items() if is_earned]


def _personality_scores(facts: _YearFacts) -> dict[account_pb2.YearRecapPersonality.ValueType, float]:
    """
    How far past each personality's bar the member is: 1.0 means just made it. See YearRecapPersonality.

    The bars still need checking against production data, see the release plan in docs/year_recap.md.
    """
    hosted, surfed, messages = facts.hosted, facts.surfed, facts.messages
    guests = len({stay.other_user_id for stay in hosted})
    scores = {
        Personality.YEAR_RECAP_PERSONALITY_HOTELS_COULD_NEVER: guests / 3,
        Personality.YEAR_RECAP_PERSONALITY_PROFESSIONAL_SOFA_TESTER: len(surfed) / 3,
        Personality.YEAR_RECAP_PERSONALITY_KARMA_FARMER: min(guests, len(surfed)) / 3 * KARMA_FARMER_BONUS,
        Personality.YEAR_RECAP_PERSONALITY_CULTURAL_EXCHANGE_PROGRAM: len(facts.guest_countries) / 5,
        Personality.YEAR_RECAP_PERSONALITY_ACCIDENTAL_ROOMMATE: max(
            (stay.nights for stay in hosted + surfed), default=0
        )
        / 7,
        Personality.YEAR_RECAP_PERSONALITY_MAIN_CHARACTER: len(facts.organized_event_attendees),
        Personality.YEAR_RECAP_PERSONALITY_COMMENT_SECTION_CELEBRITY: facts.discussions / 5,
        Personality.YEAR_RECAP_PERSONALITY_GROUP_CHAT_ADMIN: max(
            len(facts.attended_event_communities) / 3, facts.new_friends / 5
        ),
    }
    if len(surfed) >= 3:
        last_minute = sum(1 for stay in surfed if stay.days_requested_ahead <= 1)
        planned = sum(1 for stay in surfed if stay.days_requested_ahead >= 30)
        scores[Personality.YEAR_RECAP_PERSONALITY_CHAOS_TRAVELLER] = last_minute / len(surfed) / 0.5
        scores[Personality.YEAR_RECAP_PERSONALITY_SPREADSHEET_TRAVELLER] = planned / len(surfed) / 0.5
    if messages.count >= 20:
        scores[Personality.YEAR_RECAP_PERSONALITY_THREE_AM_PHILOSOPHER] = (
            messages.after_midnight / messages.count / 0.25
        )
    return scores


def _personality(facts: _YearFacts) -> account_pb2.YearRecapPersonality.ValueType:
    """
    The personality the member stands out at most. Close calls are picked at random, seeded by the member so it never
    changes for them.
    """
    scores = _personality_scores(facts)
    made_it = {personality: score for personality, score in scores.items() if score >= 1}
    if made_it:
        best = max(made_it.values())
        close = sorted(personality for personality, score in made_it.items() if score >= best * CLOSE_CALL)
        return random.Random(f"{facts.user_id}:{facts.year}").choice(close)
    # a few stays, but not enough for any: whichever they did more of, hosting wins a tie
    if facts.hosted or facts.surfed:
        if len(facts.hosted) >= len(facts.surfed):
            return Personality.YEAR_RECAP_PERSONALITY_HOTELS_COULD_NEVER
        return Personality.YEAR_RECAP_PERSONALITY_PROFESSIONAL_SOFA_TESTER
    if facts.joined.year == facts.year:
        return Personality.YEAR_RECAP_PERSONALITY_FRESH_COUCH
    return Personality.YEAR_RECAP_PERSONALITY_PLANNING_ERA


def _near_home(geom_column: InstrumentedAttribute[Geom], home: ScalarSelect[Geom]) -> ColumnElement[bool]:
    return func.ST_DWithin(func.geography(geom_column), func.geography(home), NEAR_YOU_RADIUS_METERS)


def _lookback(session: Session, context: CouchersContext, year: int) -> account_pb2.YearRecapLookback | None:
    """
    All-time numbers for a member who fell off: stays before this year but none this year. None for everyone else,
    which the caller checks first by passing only members with no stays this year.
    """
    before_this_year = (BEGINNING_OF_TIME, date(year, 1, 1))
    hosted = _stays(session, context, before_this_year, as_host=True)
    surfed = _stays(session, context, before_this_year, as_host=False)
    if not hosted and not surfed:
        return None

    all_stays = sorted(hosted + surfed, key=lambda stay: stay.from_date)
    last = all_stays[-1]
    last_was_hosted = last in hosted
    guest_ids = {stay.other_user_id for stay in hosted}
    reference_texts = list(
        session.execute(_received_references_query(context, (BEGINNING_OF_TIME, date(year + 1, 1, 1)))).scalars()
    )
    start, end = _year_bounds(year)
    home = select(User.geom).where(User.id == context.user_id).scalar_subquery()

    members_joined_near_you = session.execute(
        select(func.count())
        .select_from(User)
        .where(users_visible(context))
        .where(User.id != context.user_id)
        .where(User.joined > last.from_date)
        .where(_near_home(User.geom, home))
    ).scalar_one()
    requests_near_you = session.execute(
        select(func.count())
        .select_from(HostRequest)
        .join(Conversation, Conversation.id == HostRequest.conversation_id)
        .where(Conversation.created >= start)
        .where(Conversation.created < end)
        .where(HostRequest.host_user_id != context.user_id)
        .where(_near_home(HostRequest.hosting_location, home))
    ).scalar_one()

    guest_country = ""
    if last_was_hosted:
        guest_country = next(iter(_home_countries(session, {last.other_user_id})), "")

    return account_pb2.YearRecapLookback(
        since_year=all_stays[0].from_date.year,
        last_stay_year=last.from_date.year,
        guests_hosted=len(guest_ids),
        nights_hosted=sum(stay.nights for stay in hosted),
        guest_country_codes=sorted(_home_countries(session, guest_ids)),
        stays=len(surfed),
        countries_visited=sorted({code for stay in surfed if (code := stay.country_code)}),
        memory=account_pb2.YearRecapMemory(
            month=last.from_date.strftime("%Y-%m"),
            city=last.city,
            country_code=last.country_code or "",
            as_host=last_was_hosted,
            guest_country_code=guest_country,
        ),
        reference_words=_reference_words(reference_texts),
        references_received=len(reference_texts),
        members_joined_near_you=members_joined_near_you,
        requests_near_you=requests_near_you,
    )


def lookback_personality(lookback: account_pb2.YearRecapLookback) -> account_pb2.YearRecapPersonality.ValueType:
    """Members who fell off get one of two: Couch Legend for big past hosts, Comeback Era for everyone else"""
    if lookback.guests_hosted >= COUCH_LEGEND_MIN_GUESTS:
        return Personality.YEAR_RECAP_PERSONALITY_COUCH_LEGEND
    return Personality.YEAR_RECAP_PERSONALITY_COMEBACK_ERA


def compute_year_recap(session: Session, context: CouchersContext, year: int) -> account_pb2.YearRecap:
    user, home_lat = session.execute(select(User, func.ST_Y(User.geom)).where(User.id == context.user_id)).one()
    response_rate = session.execute(
        select(UserResponseRate).where(UserResponseRate.user_id == context.user_id)
    ).scalar_one_or_none()

    hosted = _stays(session, context, _stay_bounds(year), as_host=True)
    surfed = _stays(session, context, _stay_bounds(year), as_host=False)
    guest_ids = {stay.other_user_id for stay in hosted}
    host_ids = {stay.other_user_id for stay in surfed}
    reference_texts = list(session.execute(_received_references_query(context, _year_bounds(year))).scalars())

    facts = _YearFacts(
        user_id=context.user_id,
        year=year,
        joined=user.joined,
        birthdate=user.birthdate,
        home_lat=home_lat,
        has_pets=bool(user.has_pets),
        hosted=hosted,
        surfed=surfed,
        guest_countries=_home_countries(session, guest_ids),
        guest_languages=_languages(session, guest_ids),
        new_friends=len(_friend_ids(session, context, accepted_in_year=year)),
        references_received=len(reference_texts),
        members_invited=_members_invited(session, context, year),
        messages=_messages(session, context, year, user.timezone or "UTC"),
        attended_event_communities=_attended_event_communities(session, context, year),
        organized_event_attendees=_organized_event_attendees(session, context, year),
        discussions=_discussions(session, context, year),
        first_stay_ever=_first_stay_ever(session, context),
        requests_received=response_rate.requests if response_rate else 0,
        response_rate=response_rate.response_rate if response_rate else 0,
        response_time_66p=response_rate.response_time_66p if response_rate else None,
    )
    stamps = _stamps(facts)
    lookback = None if hosted or surfed else _lookback(session, context, year)

    return account_pb2.YearRecap(
        year=year,
        member_since_year=user.joined.astimezone(UTC).year,
        city=user.city,
        hosting=account_pb2.YearRecapHosting(
            guests=len(guest_ids),
            nights=sum(stay.nights for stay in hosted),
            guest_country_codes=sorted(facts.guest_countries),
        ),
        surfing=account_pb2.YearRecapSurfing(
            stays=len(surfed),
            nights=sum(stay.nights for stay in surfed),
            route=[
                account_pb2.YearRecapStop(
                    city=stay.city,
                    lat=round(stay.lat, 1),
                    lng=round(stay.lng, 1),
                    from_date=date_to_api(stay.from_date),
                    country_code=stay.country_code or "",
                )
                for stay in surfed
            ],
            distance_km=sum(_distance_km(a, b) for a, b in zip(surfed, surfed[1:])),
        ),
        people=account_pb2.YearRecapPeople(
            new_friends=facts.new_friends,
            friend_country_codes=sorted(_home_countries(session, _friend_ids(session, context))),
            languages_met=sorted(_languages(session, guest_ids | host_ids)),
        ),
        community=account_pb2.YearRecapCommunity(
            events_attended=len(facts.attended_event_communities),
            events_organized=len(facts.organized_event_attendees),
            event_attendees=sum(facts.organized_event_attendees),
            references_received=facts.references_received,
            communities_joined=_communities_joined(session, context, year),
            discussions=facts.discussions,
        ),
        stamps=stamps,
        personality=lookback_personality(lookback) if lookback else _personality(facts),
        together=_together(session, context, year),
        footsteps=_footsteps(session, context, year, surfed),
        reference_words=_reference_words(reference_texts),
        lookback=lookback,
    )
