import subprocess
from collections.abc import Sequence
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, cast

from sqlalchemy import Connection, Engine, create_engine, func, or_, select, text, update
from sqlalchemy.orm import Session

from couchers.constants import GUIDELINES_VERSION, HOST_REQUEST_DUPLICATE_WINDOW_HOURS, TOS_VERSION
from couchers.context import CouchersContext
from couchers.crypto import random_hex
from couchers.db import _get_base_engine, session_scope
from couchers.helpers.clusters import CHILD_NODE_TYPE
from couchers.helpers.completed_profile import has_completed_profile
from couchers.models import (
    Base,
    Cluster,
    ClusterRole,
    ClusterSubscription,
    Conversation,
    FriendRelationship,
    FriendStatus,
    HostingStatus,
    HostRequest,
    HostRequestStatus,
    LanguageAbility,
    LanguageFluency,
    Message,
    MessageType,
    ModerationObjectType,
    ModerationState,
    ModerationUserList,
    ModerationVisibility,
    Node,
    NodeType,
    Page,
    PageType,
    PageVersion,
    PassportSex,
    PhotoGallery,
    PhotoGalleryItem,
    Reference,
    ReferenceType,
    RegionLived,
    RegionVisited,
    StayProposalKind,
    StrongVerificationAttempt,
    StrongVerificationAttemptStatus,
    Thread,
    Upload,
    User,
    UserBlock,
    UserSession,
    Volunteer,
)
from couchers.models.public_trips import PublicTrip, PublicTripStatus
from couchers.moderation.utils import create_moderation
from couchers.servicers.auth import create_session
from couchers.utils import create_coordinate, create_polygon_lat_lng, now, to_multi, today
from tests.fixtures.misc import Moderator
from tests.fixtures.sessions import _MockCouchersContext


def create_schema_from_models(engine: Engine | None = None) -> None:
    """
    Create everything from the current models, not incrementally
    through migrations.
    """
    if engine is None:
        engine = _get_base_engine()

    # create sql functions (these are created in migrations otherwise)
    functions = Path(__file__).parent / "sql_functions.sql"
    with open(functions) as f, engine.connect() as conn:
        conn.execute(text(f.read()))
        conn.commit()

    Base.metadata.create_all(engine)


def populate_testing_resources(conn: Connection) -> None:
    """
    Testing version of couchers.resources.copy_resources_to_database
    """
    conn.execute(
        text("""
        INSERT INTO regions (code, name) VALUES
        ('AUS', 'Australia'),
        ('CAN', 'Canada'),
        ('CHE', 'Switzerland'),
        ('CUB', 'Cuba'),
        ('CXR', 'Christmas Island'),
        ('CZE', 'Czechia'),
        ('DEU', 'Germany'),
        ('EGY', 'Egypt'),
        ('ESP', 'Spain'),
        ('EST', 'Estonia'),
        ('FIN', 'Finland'),
        ('FRA', 'France'),
        ('GBR', 'United Kingdom'),
        ('GEO', 'Georgia'),
        ('GHA', 'Ghana'),
        ('GRC', 'Greece'),
        ('HKG', 'Hong Kong'),
        ('IRL', 'Ireland'),
        ('ISR', 'Israel'),
        ('ITA', 'Italy'),
        ('JPN', 'Japan'),
        ('LAO', 'Laos'),
        ('MEX', 'Mexico'),
        ('MMR', 'Myanmar'),
        ('NAM', 'Namibia'),
        ('NLD', 'Netherlands'),
        ('NZL', 'New Zealand'),
        ('POL', 'Poland'),
        ('PRK', 'North Korea'),
        ('REU', 'Réunion'),
        ('SGP', 'Singapore'),
        ('SWE', 'Sweden'),
        ('THA', 'Thailand'),
        ('TUR', 'Turkey'),
        ('TWN', 'Taiwan'),
        ('USA', 'United States'),
        ('VNM', 'Vietnam');
    """)
    )

    # Insert languages as textual SQL
    conn.execute(
        text("""
        INSERT INTO languages (code, name) VALUES
        ('aka', 'Akan'),
        ('arb', 'Arabic (Standard)'),
        ('deu', 'German'),
        ('eng', 'English'),
        ('fat', 'Fanti'),
        ('fil', 'Filipino'),
        ('fin', 'Finnish'),
        ('fra', 'French'),
        ('heb', 'Hebrew'),
        ('hun', 'Hungarian'),
        ('jpn', 'Japanese'),
        ('pol', 'Polish'),
        ('swe', 'Swedish'),
        ('tgl', 'Tagalog'),
        ('twi', 'Twi'),
        ('cmn', 'Chinese (Mandarin)')
    """)
    )

    with open(Path(__file__).parent.parent.parent.parent / "resources" / "timezone_areas.sql-fake", "r") as f:
        tz_sql = f.read()

    conn.execute(text(tz_sql))


def drop_database() -> None:
    with session_scope() as session:
        # postgis is required for all the Geographic Information System (GIS) stuff
        # pg_trgm is required for trigram-based search
        # btree_gist is required for gist-based exclusion constraints
        session.execute(
            text(
                "DROP SCHEMA IF EXISTS public CASCADE;"
                "DROP SCHEMA IF EXISTS logging CASCADE;"
                "DROP EXTENSION IF EXISTS postgis CASCADE;"
                "CREATE SCHEMA IF NOT EXISTS public;"
                "CREATE SCHEMA IF NOT EXISTS logging;"
                "CREATE EXTENSION postgis;"
                "CREATE EXTENSION pg_trgm;"
                "CREATE EXTENSION btree_gist;"
                "CREATE EXTENSION pg_stat_statements;"
            )
        )


@contextmanager
def autocommit_engine(url: str):
    """
    An engine that executes every statement in a transaction. Mainly needed
    because CREATE/DROP DATABASE cannot be executed any other way.
    """
    engine = create_engine(
        url,
        isolation_level="AUTOCOMMIT",
    )
    yield engine
    engine.dispose()


def make_user(moderation_state_id: int = 0, **kwargs: Any) -> User:
    """Build an unsaved user. Pass a real moderation_state_id if you intend to save it."""
    username = "test_user_" + random_hex(16)

    user = User(
        moderation_state_id=moderation_state_id,
        username=username,
        email=f"{username}@dev.couchers.org",
        hashed_password=b"$argon2id$v=19$m=65536,t=2,p=1$4cjGg1bRaZ10k+7XbIDmFg$tZG7JaLrkfyfO7cS233ocq7P8rf3znXR7SAfUt34kJg",
        name=username.capitalize(),
        hosting_status=HostingStatus.cant_host,
        city="Testing city",
        hometown="Test hometown",
        community_standing=0.5,
        birthdate=today() - timedelta(days=365 * 30),  # ~30 years old, far enough from the 18 cutoff
        gender="Woman",
        pronouns="",
        occupation="Tester",
        education="UST(esting)",
        about_me="I test things",
        things_i_like="Code",
        about_place="My place has a lot of testing paraphenelia",
        additional_information="I can be a bit testy",
        accepted_tos=TOS_VERSION,
        geom=create_coordinate(40.7108, -73.9740),
        geom_radius=100,
        last_onboarding_email_sent=now(),
        last_donated=now(),
    )
    user.accepted_community_guidelines = GUIDELINES_VERSION
    user.onboarding_emails_sent = 1

    # Ensure superusers are also editors (DB constraint)
    if kwargs.get("is_superuser") and "is_editor" not in kwargs:
        kwargs["is_editor"] = True

    for key, value in kwargs.items():
        setattr(user, key, value)

    return user


def generate_user(
    *,
    delete_user=False,
    complete_profile=True,
    strong_verification=False,
    regions_visited: Sequence[str] = (),
    regions_lived: Sequence[str] = (),
    language_abilities: Sequence[tuple[str, LanguageFluency]] = (),
    **kwargs: Any,
) -> tuple[User, str]:
    """
    Create a new user, return session token

    The user is detached from any session, and you can access its static attributes, but you can't modify it

    Use this most of the time
    """
    with session_scope() as session:
        user: User | None = None

        def create_user(moderation_state_id: int) -> int:
            nonlocal user
            user = make_user(moderation_state_id=moderation_state_id, **kwargs)
            session.add(user)
            session.flush()
            return user.id

        create_moderation(
            session=session,
            object_type=ModerationObjectType.user,
            object_id=create_user,
        )
        assert user is not None

        # Create a profile gallery for the user and link it
        profile_gallery = PhotoGallery(owner_user_id=user.id)
        session.add(profile_gallery)
        session.flush()
        user.profile_gallery_id = profile_gallery.id

        for region in regions_visited:
            session.add(RegionVisited(user_id=user.id, region_code=region))

        for region in regions_lived:
            session.add(RegionLived(user_id=user.id, region_code=region))

        for lang, fluency in language_abilities:
            session.add(LanguageAbility(user_id=user.id, language_code=lang, fluency=fluency))

        # this expires the user, so now it's "dirty"
        context = cast(CouchersContext, _MockCouchersContext())
        token, _ = create_session(context, session, user, False, set_cookie=False)

        # deleted user aborts session creation, hence this follows and necessitates a second commit
        if delete_user:
            user.deleted_at = now()

        # spaced out well beyond the per-viewer search noise so search order follows creation order
        user.recommendation_score = 1e10 - 100 * user.id

        if complete_profile:
            key = random_hex(32)
            session.add(
                Upload(
                    key=key,
                    filename=random_hex(32) + ".jpg",
                    creator_user_id=user.id,
                )
            )
            session.add(
                PhotoGalleryItem(
                    gallery_id=profile_gallery.id,
                    upload_key=key,
                    position=0,
                )
            )
            session.flush()

            user.about_me = "I have a complete profile!\n" * 20

        if strong_verification:
            attempt = StrongVerificationAttempt(
                verification_attempt_token=f"verification_attempt_token_{user.id}",
                user_id=user.id,
                status=StrongVerificationAttemptStatus.succeeded,
                has_full_data=True,
                passport_encrypted_data=b"not real",
                passport_date_of_birth=user.birthdate,
                passport_sex={"Woman": PassportSex.female, "Man": PassportSex.male}.get(
                    user.gender, PassportSex.unspecified
                ),
                has_minimal_data=True,
                passport_expiry_date=date.today() + timedelta(days=10),
                passport_nationality="UTO",
                passport_last_three_document_chars=f"{user.id:03}",
                iris_token=f"iris_token_{user.id}",
                iris_session_id=user.id,
            )
            session.add(attempt)
            session.flush()
            assert attempt.has_strong_verification(user)

        session.commit()

        assert has_completed_profile(session, user) == complete_profile

        # refresh it, undoes the expiry
        session.refresh(user)

        # this loads the user's timezone info which is lazy loaded, otherwise we'll get issues if we try to refer to it
        user.timezone  # noqa: B018

        # allows detaches the user from the session, allowing its use outside this session
        session.expunge(user)

    return user, token


def generate_moderator() -> Moderator:
    """
    Create a new moderator (superuser), wrapped to exercise the moderation API.

    Prefer the `moderator` fixture, unless the moderator must be created after the test changes the clock.
    """
    user, token = generate_user(is_superuser=True)
    return Moderator(user, token)


def get_user_id_and_token(session: Session, username: str) -> tuple[int, str]:
    user_id = session.execute(select(User.id).where(User.username == username)).scalar_one()
    token = session.execute(select(UserSession.token).where(UserSession.user_id == user_id)).scalar_one()
    return user_id, token


def make_friends(user1: User, user2: User) -> None:
    with session_scope() as session:
        # Create moderation state with VISIBLE status (approved friendship for tests)
        moderation_state = ModerationState(
            object_type=ModerationObjectType.friend_request,
            object_id=0,  # Placeholder, will be updated
            visibility=ModerationVisibility.visible,
        )
        session.add(moderation_state)
        session.flush()

        friend_relationship = FriendRelationship(
            from_user_id=user1.id,
            to_user_id=user2.id,
            status=FriendStatus.accepted,
            moderation_state_id=moderation_state.id,
        )
        session.add(friend_relationship)
        session.flush()

        # Update the moderation state with the actual object id
        moderation_state.object_id = friend_relationship.id


def make_user_block(user1: User, user2: User) -> None:
    with session_scope() as session:
        user_block = UserBlock(
            blocking_user_id=user1.id,
            blocked_user_id=user2.id,
        )
        session.add(user_block)


def make_user_invisible(user_id: int) -> None:
    with session_scope() as session:
        session.execute(update(User).where(User.id == user_id).values(banned_at=func.now()))


def backdate_conversations() -> None:
    """
    Shifts every existing conversation back past the duplicate-request window so the next
    CreateHostRequest to the same host isn't rejected. Shifting them all by the same amount keeps
    their relative order, which the listing tests rely on.
    """
    with session_scope() as session:
        session.execute(
            update(Conversation).values(
                created=Conversation.created - timedelta(hours=HOST_REQUEST_DUPLICATE_WINDOW_HOURS, minutes=1)
            )
        )


# This doubles as get_FriendRequest, since a friend request is just a pending friend relationship
def get_friend_relationship(user1: User, user2: User) -> FriendRelationship | None:
    with session_scope() as session:
        friend_relationship = session.execute(
            select(FriendRelationship).where(
                or_(
                    (FriendRelationship.from_user_id == user1.id and FriendRelationship.to_user_id == user2.id),
                    (FriendRelationship.from_user_id == user2.id and FriendRelationship.to_user_id == user1.id),
                )
            )
        ).scalar_one_or_none()

        session.expunge(friend_relationship)
        return friend_relationship


def add_users_to_new_moderation_list(users: list[User]) -> int:
    """Group users as duplicated accounts"""
    with session_scope() as session:
        moderation_user_list = ModerationUserList()
        session.add(moderation_user_list)
        session.flush()
        for user in users:
            refreshed_user = session.get_one(User, user.id)
            moderation_user_list.users.append(refreshed_user)
        return moderation_user_list.id


def pg_dump_is_available() -> bool:
    result = subprocess.run(["which", "pg_dump"], stdout=subprocess.PIPE, encoding="ascii")
    return result.returncode == 0


def make_volunteer(started_volunteering: date, show_on_team_page: bool = True, **kwargs: Any) -> Volunteer:
    vol = Volunteer(show_on_team_page=show_on_team_page, **kwargs)
    vol.started_volunteering = started_volunteering

    return vol


# Communities


def create_community(
    session: Session,
    interval_lb: int,
    interval_ub: int,
    name: str,
    admins: list[User],
    extra_members: list[User],
    parent: Node | None,
) -> Node:
    node_type = CHILD_NODE_TYPE[parent.node_type if parent else None]
    node = Node(
        # The community covers the interval [interval_lb, interval_ub] of a 1D world along y in [0, 2].
        geom=to_multi(
            create_polygon_lat_lng(
                [[interval_lb, 0], [interval_lb, 2], [interval_ub, 2], [interval_ub, 0], [interval_lb, 0]]
            )
        ),
        parent_node_id=parent.id if parent else None,
        node_type=node_type,
    )
    session.add(node)
    session.flush()
    cluster = Cluster(
        name=f"{name}",
        description=f"Description for {name}",
        parent_node_id=node.id,
        is_official_cluster=True,
    )
    session.add(cluster)
    session.flush()
    thread = Thread()
    session.add(thread)
    session.flush()
    main_page = Page(
        parent_node_id=cluster.parent_node_id,
        creator_user_id=admins[0].id,
        owner_cluster_id=cluster.id,
        type=PageType.main_page,
        thread_id=thread.id,
    )
    session.add(main_page)
    session.flush()
    page_version = PageVersion(
        page_id=main_page.id,
        editor_user_id=admins[0].id,
        title=f"Main page for the {name} community",
        content="There is nothing here yet...",
    )
    session.add(page_version)
    for admin in admins:
        cluster.cluster_subscriptions.append(
            ClusterSubscription(
                user_id=admin.id,
                cluster_id=cluster.id,
                role=ClusterRole.admin,
            )
        )
    for member in extra_members:
        cluster.cluster_subscriptions.append(
            ClusterSubscription(
                user_id=member.id,
                cluster_id=cluster.id,
                role=ClusterRole.member,
            )
        )
    session.commit()
    # other members will be added by enforce_community_memberships()
    return node


def create_group(
    session: Session, name: str, admins: list[User], members: list[User], parent_community: Node | None
) -> Cluster:
    assert parent_community is not None
    cluster = Cluster(
        name=f"{name}",
        description=f"Description for {name}",
        parent_node_id=parent_community.id,
    )
    session.add(cluster)
    session.flush()
    thread = Thread()
    session.add(thread)
    session.flush()
    main_page = Page(
        parent_node_id=cluster.parent_node_id,
        creator_user_id=admins[0].id,
        owner_cluster_id=cluster.id,
        type=PageType.main_page,
        thread_id=thread.id,
    )
    session.add(main_page)
    session.flush()
    page_version = PageVersion(
        page_id=main_page.id,
        editor_user_id=admins[0].id,
        title=f"Main page for the {name} community",
        content="There is nothing here yet...",
    )
    session.add(page_version)
    for admin in admins:
        cluster.cluster_subscriptions.append(
            ClusterSubscription(
                user_id=admin.id,
                cluster_id=cluster.id,
                role=ClusterRole.admin,
            )
        )
    for member in members:
        cluster.cluster_subscriptions.append(
            ClusterSubscription(
                user_id=member.id,
                cluster_id=cluster.id,
                role=ClusterRole.member,
            )
        )
    session.commit()
    return cluster


def get_community_id(session: Session, community_name: str) -> int:
    return session.execute(
        select(Cluster.parent_node_id).where(Cluster.is_official_cluster).where(Cluster.name == community_name)
    ).scalar_one()


def get_group_id(session: Session, group_name: str) -> int:
    return session.execute(
        select(Cluster.id).where(~Cluster.is_official_cluster).where(Cluster.name == group_name)
    ).scalar_one()


def make_node(node_type: NodeType = NodeType.locality, small_community_features_enabled: bool = True) -> int:
    # Polygon inside the fake Europe/Helsinki timezone area so node.timezone resolves.
    with session_scope() as session:
        node = Node(
            geom=to_multi(create_polygon_lat_lng([[60, 24], [60, 26], [62, 26], [62, 24], [60, 24]])),
            node_type=node_type,
        )
        session.add(node)
        session.flush()
        cluster = Cluster(
            name="Test community",
            description="Test",
            parent_node_id=node.id,
            is_official_cluster=True,
            small_community_features_enabled=small_community_features_enabled,
        )
        session.add(cluster)
        session.flush()
        return node.id


def _get_or_create_any_node(session: Session) -> Node:
    node = session.execute(select(Node).limit(1)).scalar_one_or_none()
    if node is None:
        node = Node(
            geom=to_multi(create_polygon_lat_lng([[0, 0], [0, 2], [2, 2], [2, 0], [0, 0]])),
            node_type=NodeType.locality,
        )
        session.add(node)
        session.flush()
    return node


# Public trips


def create_public_trip(session: Session, user_id: int, from_date: date, to_date: date) -> int:
    node = _get_or_create_any_node(session)
    moderation_state = ModerationState(
        object_type=ModerationObjectType.public_trip,
        object_id=0,
        visibility=ModerationVisibility.visible,
    )
    session.add(moderation_state)
    session.flush()
    trip = PublicTrip(
        user_id=user_id,
        node_id=node.id,
        from_date=from_date,
        to_date=to_date,
        description="Looking for a host!",
        status=PublicTripStatus.searching_for_host,
        moderation_state_id=moderation_state.id,
    )
    session.add(trip)
    session.flush()
    moderation_state.object_id = trip.id
    return trip.id


def create_trip_directly(
    user_id: int,
    node_id: int,
    from_date,
    to_date,
    *,
    description: str = "Looking for a host!",
    status=None,
    same_gender_only: bool = False,
    visibility: ModerationVisibility = ModerationVisibility.visible,
) -> int:
    with session_scope() as session:
        moderation_state = ModerationState(
            object_type=ModerationObjectType.public_trip,
            object_id=0,  # placeholder, set after PublicTrip flush
            visibility=visibility,
        )
        session.add(moderation_state)
        session.flush()
        trip = PublicTrip(
            user_id=user_id,
            node_id=node_id,
            from_date=from_date,
            to_date=to_date,
            description=description,
            status=status or PublicTripStatus.searching_for_host,
            same_gender_only=same_gender_only,
            moderation_state_id=moderation_state.id,
        )
        session.add(trip)
        session.flush()
        moderation_state.object_id = trip.id
        return trip.id


def create_trip_on_any_node(
    user_id: int,
    from_date,
    to_date,
    *,
    status=None,
    same_gender_only: bool = False,
    visibility: ModerationVisibility = ModerationVisibility.visible,
) -> int:
    with session_scope() as session:
        node_id = _get_or_create_any_node(session).id
    return create_trip_directly(
        user_id,
        node_id,
        from_date,
        to_date,
        status=status,
        same_gender_only=same_gender_only,
        visibility=visibility,
    )


# Host requests


def create_host_request(
    session: Session,
    surfer_user_id: int,
    host_user_id: int,
    host_request_age: timedelta = timedelta(days=15),
    status: HostRequestStatus = HostRequestStatus.confirmed,
    host_reason_didnt_meetup: str | None = None,
    surfer_reason_didnt_meetup: str | None = None,
    is_offer: bool = False,
) -> int:
    """
    Create a host request that's `host_request_age` old

    If `is_offer`, it's an offer on a public trip, so the host initiated it and the surfer received it.
    """
    from_date = today() - host_request_age - timedelta(days=2)
    to_date = today() - host_request_age
    fake_created = now() - host_request_age - timedelta(days=3)

    if is_offer:
        initiator_user_id, recipient_user_id = host_user_id, surfer_user_id
        initiator_reason, recipient_reason = host_reason_didnt_meetup, surfer_reason_didnt_meetup
    else:
        initiator_user_id, recipient_user_id = surfer_user_id, host_user_id
        initiator_reason, recipient_reason = surfer_reason_didnt_meetup, host_reason_didnt_meetup

    public_trip_id = create_public_trip(session, surfer_user_id, from_date, to_date) if is_offer else None

    conversation = Conversation()
    session.add(conversation)
    session.flush()

    msg1 = Message(
        conversation_id=conversation.id,
        author_id=initiator_user_id,
        message_type=MessageType.chat_created,
    )
    msg1.time = fake_created + timedelta(seconds=1)
    session.add(msg1)

    msg2 = Message(
        conversation_id=conversation.id,
        author_id=initiator_user_id,
        text="Hi, I'm requesting to be hosted." if not is_offer else "Hi, I'd love to host you.",
        message_type=MessageType.text,
    )
    msg2.time = fake_created + timedelta(seconds=2)
    session.add(msg2)
    session.flush()

    moderation_state = create_moderation(
        session,
        ModerationObjectType.host_request,
        conversation.id,
        initiator_user_id,
    )

    host_request = HostRequest(
        conversation_id=conversation.id,
        initiator_user_id=initiator_user_id,
        recipient_user_id=recipient_user_id,
        proposal_kind=StayProposalKind.invitation if is_offer else StayProposalKind.request,
        from_date=from_date,
        to_date=to_date,
        status=status,
        initiator_last_seen_message_id=msg2.id,
        recipient_reason_didnt_meetup=recipient_reason,
        initiator_reason_didnt_meetup=initiator_reason,
        hosting_city="Test City",
        hosting_location=create_coordinate(0, 0),
        hosting_radius=10,
        moderation_state_id=moderation_state.id,
        public_trip_id=public_trip_id,
    )
    session.add(host_request)
    session.commit()
    return host_request.conversation_id


def create_host_request_by_date(
    session: Session,
    surfer_user_id: int,
    host_user_id: int,
    from_date: date,
    to_date: date,
    status: HostRequestStatus,
    host_sent_request_reminders: int,
    last_sent_request_reminder_time: datetime,
) -> int:
    conversation = Conversation()
    session.add(conversation)
    session.flush()

    msg1 = Message(
        conversation_id=conversation.id,
        author_id=surfer_user_id,
        message_type=MessageType.chat_created,
    )
    msg1.time = from_date + timedelta(seconds=1)  # type: ignore[assignment]
    session.add(msg1)

    # Unused for now, but every host request must have a message.
    msg2 = Message(
        conversation_id=conversation.id,
        author_id=surfer_user_id,
        text="Hi, I'm requesting to be hosted.",
        message_type=MessageType.text,
    )
    msg2.time = from_date + timedelta(seconds=2)  # type: ignore[assignment]
    session.add(msg2)
    session.flush()

    moderation_state = create_moderation(
        session,
        ModerationObjectType.host_request,
        conversation.id,
        surfer_user_id,
    )

    host_request = HostRequest(
        conversation_id=conversation.id,
        initiator_user_id=surfer_user_id,
        recipient_user_id=host_user_id,
        proposal_kind=StayProposalKind.request,
        from_date=from_date,
        to_date=to_date,
        status=status,
        hosting_city="Test City",
        hosting_location=create_coordinate(0, 0),
        hosting_radius=10,
        moderation_state_id=moderation_state.id,
    )
    host_request.recipient_sent_request_reminders = host_sent_request_reminders
    host_request.last_sent_request_reminder_time = last_sent_request_reminder_time

    session.add(host_request)
    session.commit()
    return host_request.conversation_id


# References


def create_host_reference(
    session: Session,
    from_user_id: int,
    to_user_id: int,
    reference_age: timedelta,
    *,
    surfing: bool = True,
    host_request_id: int | None = None,
) -> tuple[int, int]:
    if host_request_id:
        actual_host_request_id = host_request_id
    else:
        if surfing:
            actual_host_request_id = host_request_id or create_host_request(
                session, from_user_id, to_user_id, reference_age + timedelta(days=1)
            )
        else:
            actual_host_request_id = host_request_id or create_host_request(
                session, to_user_id, from_user_id, reference_age + timedelta(days=1)
            )

    host_request = session.execute(
        select(HostRequest).where(HostRequest.conversation_id == actual_host_request_id)
    ).scalar_one()

    if host_request.initiator_user_id == from_user_id:
        reference_type = ReferenceType.surfed
        to_user_id = host_request.recipient_user_id
        assert from_user_id == host_request.initiator_user_id
    else:
        reference_type = ReferenceType.hosted
        to_user_id = host_request.initiator_user_id
        assert from_user_id == host_request.recipient_user_id

    moderation_state = ModerationState(
        object_type=ModerationObjectType.reference,
        object_id=0,  # placeholder, set after Reference flush
        visibility=ModerationVisibility.visible,
    )
    session.add(moderation_state)
    session.flush()

    reference = Reference(
        from_user_id=from_user_id,
        to_user_id=to_user_id,
        host_request_id=host_request.conversation_id,
        text="Dummy reference",
        rating=0.5,
        was_appropriate=True,
        reference_type=reference_type,
        moderation_state_id=moderation_state.id,
    )
    reference.time = now() - reference_age

    session.add(reference)
    session.flush()
    moderation_state.object_id = reference.id
    session.commit()
    return reference.id, actual_host_request_id


def create_friend_reference(session: Session, from_user_id: int, to_user_id: int, reference_age: timedelta) -> int:
    moderation_state = ModerationState(
        object_type=ModerationObjectType.reference,
        object_id=0,  # placeholder, set after Reference flush
        visibility=ModerationVisibility.visible,
    )
    session.add(moderation_state)
    session.flush()

    reference = Reference(
        from_user_id=from_user_id,
        to_user_id=to_user_id,
        reference_type=ReferenceType.friend,
        text="Test friend request",
        rating=0.4,
        was_appropriate=True,
        moderation_state_id=moderation_state.id,
    )
    reference.time = now() - reference_age
    session.add(reference)
    session.flush()
    moderation_state.object_id = reference.id
    session.commit()
    return reference.id
