import enum
from datetime import date, datetime
from typing import TYPE_CHECKING, Any

from geoalchemy2 import Geometry
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Computed,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    String,
    and_,
    func,
    select,
    text,
)
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship
from sqlalchemy.sql import expression

from couchers.models.base import Base, Geom
from couchers.models.moderation import ModerationObjectType
from couchers.models.static import TimezoneArea
from couchers.utils import date_in_timezone, now

if TYPE_CHECKING:
    from couchers.models.conversations import Conversation
    from couchers.models.moderation import ModerationState
    from couchers.models.public_trips import PublicTrip
    from couchers.models.users import User


class HostRequestStatus(enum.Enum):
    pending = enum.auto()
    accepted = enum.auto()
    declined = enum.auto()
    confirmed = enum.auto()
    cancelled = enum.auto()


class StayProposalKind(enum.Enum):
    # a surfer asking a host to stay
    request = enum.auto()
    # a host inviting the traveller of a public trip to stay
    invitation = enum.auto()


class HostRequestQuality(enum.Enum):
    high_quality = enum.auto()
    okay_quality = enum.auto()
    low_quality = enum.auto()


class HostRequest(Base, kw_only=True):
    """
    A request to stay with a host.

    There are two independent role axes here, and they only coincide for a normal host request:

    * initiator/recipient is the conversation role: who proposed the stay and who responds to it. The whole
      status state machine, unread tracking and archiving key off this axis.
    * surfer/host is the stay role: whose couch it is. References, feedback, response rates and metrics key
      off this axis.

    An invitation on a public trip (proposal_kind == invitation) reverses them: the host initiates and the traveller
    responds. surfer_user_id and host_user_id are generated from proposal_kind so the stay role can never drift out of
    sync.
    """

    __tablename__ = "host_requests"
    __moderation_author_column__ = "initiator_user_id"
    __moderation_object_type__ = ModerationObjectType.host_request
    __moderation_has_own_visibility_mechanism__ = False

    conversation_id: Mapped[int] = mapped_column("id", ForeignKey("conversations.id"), primary_key=True)
    initiator_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    recipient_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)

    proposal_kind: Mapped[StayProposalKind] = mapped_column(Enum(StayProposalKind))

    surfer_user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"),
        Computed(
            "case when proposal_kind = 'request' then initiator_user_id else recipient_user_id end", persisted=True
        ),
        index=True,
        init=False,
    )
    host_user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"),
        Computed(
            "case when proposal_kind = 'request' then recipient_user_id else initiator_user_id end", persisted=True
        ),
        index=True,
        init=False,
    )

    # Unified Moderation System
    moderation_state_id: Mapped[int] = mapped_column(ForeignKey("moderation_states.id"), index=True)

    hosting_city: Mapped[str] = mapped_column(String)
    hosting_location: Mapped[Geom] = mapped_column(Geometry("POINT", srid=4326))
    hosting_radius: Mapped[float] = mapped_column(Float)

    # from/to dates, local to the stay's timezone
    from_date: Mapped[date] = mapped_column(Date)
    to_date: Mapped[date] = mapped_column(Date)

    # Timezone at the location of the stay.
    # Not deferred because we always need it to interpret the dates.
    timezone: Mapped[str] = column_property(
        func.coalesce(
            select(TimezoneArea.tzid)
            .where(func.ST_Contains(TimezoneArea.geom, hosting_location))
            .limit(1)
            .scalar_subquery(),
            "Etc/UTC",
        )
    )

    # timezone-aware start and end times of the request, can be compared to now()
    start_time = column_property(date_in_timezone(from_date, timezone))
    end_time = column_property(date_in_timezone(to_date, timezone) + text("interval '1 days'"))
    start_time_to_write_reference = column_property(date_in_timezone(to_date, timezone))
    # notice 1 day for midnight at the *end of the day*, then 14 days to write a ref
    end_time_to_write_reference = column_property(date_in_timezone(to_date, timezone) + text("interval '15 days'"))

    status: Mapped[HostRequestStatus] = mapped_column(Enum(HostRequestStatus))
    is_recipient_archived: Mapped[bool] = mapped_column(Boolean, default=False, server_default=expression.false())
    is_initiator_archived: Mapped[bool] = mapped_column(Boolean, default=False, server_default=expression.false())

    recipient_last_seen_message_id: Mapped[int] = mapped_column(BigInteger, default=0)
    initiator_last_seen_message_id: Mapped[int] = mapped_column(BigInteger, default=0)

    # number of reference reminders sent out
    recipient_sent_reference_reminders: Mapped[int] = mapped_column(BigInteger, server_default=text("0"), init=False)
    initiator_sent_reference_reminders: Mapped[int] = mapped_column(BigInteger, server_default=text("0"), init=False)
    recipient_sent_request_reminders: Mapped[int] = mapped_column(BigInteger, server_default=text("0"), init=False)
    last_sent_request_reminder_time: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), init=False
    )

    # reason why the host/surfer marked that they didn't meet up
    # if null then they haven't marked it such
    host_reason_didnt_meetup: Mapped[str | None] = mapped_column(String, default=None)
    surfer_reason_didnt_meetup: Mapped[str | None] = mapped_column(String, default=None)

    # set exactly when proposal_kind == invitation
    public_trip_id: Mapped[int | None] = mapped_column(ForeignKey("public_trips.id"), index=True, default=None)

    initiator: Mapped[User] = relationship(
        init=False, backref="host_requests_initiated", foreign_keys="HostRequest.initiator_user_id"
    )
    recipient: Mapped[User] = relationship(
        init=False, backref="host_requests_received", foreign_keys="HostRequest.recipient_user_id"
    )
    # viewonly since the underlying columns are generated and can't be written through
    surfer: Mapped[User] = relationship(init=False, foreign_keys="HostRequest.surfer_user_id", viewonly=True)
    host: Mapped[User] = relationship(init=False, foreign_keys="HostRequest.host_user_id", viewonly=True)
    conversation: Mapped[Conversation] = relationship(init=False)
    moderation_state: Mapped[ModerationState] = relationship(init=False)
    public_trip: Mapped[PublicTrip | None] = relationship(init=False, back_populates="host_requests")

    __table_args__ = (
        # allows fast lookup as to whether they didn't meet up
        Index(
            "ix_host_requests_host_didnt_meetup",
            host_reason_didnt_meetup != None,
        ),
        Index(
            "ix_host_requests_surfer_didnt_meetup",
            surfer_reason_didnt_meetup != None,
        ),
        # Used for figuring out who needs a reminder to respond
        Index(
            "ix_host_requests_status_reminder_counts",
            status,
            recipient_sent_request_reminders,
            last_sent_request_reminder_time,
            from_date,
        ),
        # A host can have at most one standing offer per public trip; withdrawn or declined ones don't count
        Index(
            "ix_host_requests_one_active_offer_per_trip",
            public_trip_id,
            initiator_user_id,
            unique=True,
            postgresql_where=and_(
                proposal_kind == StayProposalKind.invitation,
                status.not_in([HostRequestStatus.cancelled, HostRequestStatus.declined]),
            ),
        ),
        CheckConstraint(
            "(proposal_kind = 'invitation') = (public_trip_id IS NOT NULL)",
            name="public_trip_id_iff_invitation",
        ),
    )

    @hybrid_property
    def can_write_reference(self) -> Any:
        return (
            ((self.status == HostRequestStatus.confirmed) | (self.status == HostRequestStatus.accepted))
            & (now() >= self.start_time_to_write_reference)
            & (now() <= self.end_time_to_write_reference)
        )

    @can_write_reference.expression
    def can_write_reference_expr(cls) -> Any:  # noqa: ARG003,D102
        return (
            ((cls.status == HostRequestStatus.confirmed) | (cls.status == HostRequestStatus.accepted))
            & (func.now() >= cls.start_time_to_write_reference)
            & (func.now() <= cls.end_time_to_write_reference)
        )

    def __repr__(self) -> str:
        return f"HostRequest(id={self.conversation_id}, initiator_user_id={self.initiator_user_id}, recipient_user_id={self.recipient_user_id}...)"


class HostRequestDateHistory(Base, kw_only=True):
    """
    Append-only snapshot log of host requests' stay dates, for analytics.
    Updated when stays are created or when their dates are changed.
    """

    __tablename__ = "host_request_date_history"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, init=False)
    time: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), init=False)
    host_request_id: Mapped[int] = mapped_column(ForeignKey("host_requests.id"))
    from_date: Mapped[date] = mapped_column(Date)
    to_date: Mapped[date] = mapped_column(Date)

    host_request: Mapped[HostRequest] = relationship(init=False)

    __table_args__ = (Index("ix_host_request_date_history_host_request_id_time", host_request_id, time),)


class HostRequestFeedback(Base, kw_only=True):
    """
    Private feedback from a host about a host request
    """

    __tablename__ = "host_request_feedbacks"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, init=False)
    time: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), init=False)
    host_request_id: Mapped[int] = mapped_column(ForeignKey("host_requests.id"))

    from_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    to_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)

    request_quality: Mapped[HostRequestQuality | None] = mapped_column(Enum(HostRequestQuality), default=None)
    decline_reason: Mapped[str | None] = mapped_column(String, default=None)  # plain text

    host_request: Mapped[HostRequest] = relationship(init=False)

    __table_args__ = (
        # Each user can leave at most one friend reference to another user
        Index(
            "ix_unique_host_req_feedback",
            from_user_id,
            to_user_id,
            host_request_id,
            unique=True,
        ),
    )
