import logging
from datetime import date, timedelta

import grpc
from google.protobuf import empty_pb2
from sqlalchemy import exists, select
from sqlalchemy.orm import Session, aliased
from sqlalchemy.sql import and_, func, or_

from couchers.constants import (
    HOST_REQUEST_DUPLICATE_WINDOW_HOURS,
    HOST_REQUEST_MIN_LENGTH_UTF16,
    PUBLIC_TRIP_OFFER_MIN_LENGTH_UTF16,
    RESPONSE_TIME_EXPECTATION,
)
from couchers.context import CouchersContext, make_notification_user_context
from couchers.event_log import log_event
from couchers.helpers.completed_profile import has_completed_profile
from couchers.helpers.host_requests import HOST_REQUEST_NOTIFICATION_TOPIC_ACTIONS, unseen_host_request_message_count
from couchers.helpers.messages import api2hostrequeststatus, hostrequeststatus2api, message_to_pb
from couchers.materialized_views import UserResponseRate
from couchers.metrics import (
    account_age_on_host_request_create_histogram,
    host_request_first_response_histogram,
    host_request_responses_counter,
    host_requests_sent_counter,
    public_trip_offers_sent_counter,
    sent_messages_counter,
)
from couchers.models import (
    Conversation,
    HostRequest,
    HostRequestFeedback,
    HostRequestQuality,
    HostRequestStatus,
    Message,
    MessageType,
    ModerationObjectType,
    RateLimitAction,
    StayProposalKind,
    User,
)
from couchers.models.notifications import NotificationTopicAction
from couchers.moderation.utils import create_moderation
from couchers.notifications.notify import mark_notifications_seen, notify
from couchers.proto import (
    messages_pb2,
    notification_data_pb2,
    requests_pb2,
    requests_pb2_grpc,
)
from couchers.rate_limits.check import process_rate_limits_and_check_abort
from couchers.rate_limits.definitions import RATE_LIMIT_HOURS
from couchers.servicers.api import response_rate_to_pb, user_model_to_pb
from couchers.sql import to_bool, users_visible, where_moderated_content_visible, where_users_column_visible
from couchers.utils import (
    Timestamp_from_datetime,
    date_id_from_page_token,
    date_id_to_page_token,
    date_to_api,
    get_coordinates,
    now,
    parse_date,
    strip_text,
    today_in_timezone,
    utf16_length,
)

logger = logging.getLogger(__name__)

DEFAULT_PAGINATION_LENGTH = 10
MAX_PAGE_SIZE = 50


hostrequestquality2sql = {
    requests_pb2.HOST_REQUEST_QUALITY_UNSPECIFIED: None,
    requests_pb2.HOST_REQUEST_QUALITY_LOW: HostRequestQuality.low_quality,
    requests_pb2.HOST_REQUEST_QUALITY_OKAY: HostRequestQuality.okay_quality,
    requests_pb2.HOST_REQUEST_QUALITY_HIGH: HostRequestQuality.high_quality,
}


def host_request_to_pb(
    host_request: HostRequest, session: Session, context: CouchersContext
) -> requests_pb2.HostRequest:
    initial_message = session.execute(
        select(Message)
        .where(Message.conversation_id == host_request.conversation_id)
        .order_by(Message.id.asc())
        .limit(1)
    ).scalar_one()

    latest_message = session.execute(
        select(Message)
        .where(Message.conversation_id == host_request.conversation_id)
        .order_by(Message.id.desc())
        .limit(1)
    ).scalar_one()

    unseen_message_count = session.execute(
        select(unseen_host_request_message_count(context.user_id)).where(
            HostRequest.conversation_id == host_request.conversation_id
        )
    ).scalar_one()

    lat, lng = get_coordinates(host_request.hosting_location)

    # public-trip offers aren't asked for feedback: their recipient is the traveller, not a host
    need_feedback = False
    if (
        context.user_id == host_request.recipient_user_id
        and host_request.status == HostRequestStatus.declined
        and host_request.proposal_kind == StayProposalKind.request
    ):
        need_feedback = not session.execute(
            select(
                exists().where(
                    HostRequestFeedback.from_user_id == context.user_id,
                    HostRequestFeedback.host_request_id == host_request.conversation_id,
                )
            )
        ).scalar_one()

    return requests_pb2.HostRequest(
        host_request_id=host_request.conversation_id,
        surfer_user_id=host_request.surfer_user_id,
        host_user_id=host_request.host_user_id,
        status=hostrequeststatus2api[host_request.status],
        created=Timestamp_from_datetime(initial_message.time),
        response_deadline=Timestamp_from_datetime(initial_message.time + RESPONSE_TIME_EXPECTATION),
        from_date=date_to_api(host_request.from_date),
        to_date=date_to_api(host_request.to_date),
        timezone=host_request.timezone,
        last_seen_message_id=(
            host_request.initiator_last_seen_message_id
            if context.user_id == host_request.initiator_user_id
            else host_request.recipient_last_seen_message_id
        ),
        latest_message=message_to_pb(latest_message),
        hosting_city=host_request.hosting_city,
        hosting_lat=lat,
        hosting_lng=lng,
        hosting_radius=host_request.hosting_radius,
        need_host_request_feedback=need_feedback,
        is_archived=(
            host_request.is_recipient_archived
            if context.user_id == host_request.recipient_user_id
            else host_request.is_initiator_archived
        ),
        public_trip_id=host_request.public_trip_id,
        unseen_message_count=unseen_message_count,
    )


def _get_visible_participating_host_request(
    host_request_id: int, session: Session, context: CouchersContext
) -> HostRequest:
    """
    Gets a host request the user can see and is a party to, or aborts with NOT_FOUND.
    """
    host_request = session.execute(
        where_moderated_content_visible(
            where_users_column_visible(
                where_users_column_visible(
                    select(HostRequest),
                    context,
                    HostRequest.initiator_user_id,
                ),
                context,
                HostRequest.recipient_user_id,
            ),
            context,
            HostRequest,
            is_list_operation=False,
        )
        .where(HostRequest.conversation_id == host_request_id)
        .where(or_(HostRequest.initiator_user_id == context.user_id, HostRequest.recipient_user_id == context.user_id))
    ).scalar_one_or_none()

    if not host_request:
        context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "host_request_not_found")

    return host_request


def _possibly_observe_first_response_time(
    session: Session, host_request: HostRequest, user_id: int, response_type: str
) -> None:
    # if this is the first response then there's nothing by this user yet
    assert host_request.recipient_user_id == user_id

    # on a public trip offer the recipient is the traveller, so this isn't a host's response time
    if host_request.proposal_kind == StayProposalKind.invitation:
        return

    number_messages_by_host = session.execute(
        select(func.count())
        .where(Message.conversation_id == host_request.conversation_id)
        .where(Message.author_id == user_id)
    ).scalar_one_or_none()

    if number_messages_by_host == 0:
        host_gender = session.execute(select(User.gender).where(User.id == host_request.host_user_id)).scalar_one()
        surfer_gender = session.execute(select(User.gender).where(User.id == host_request.surfer_user_id)).scalar_one()
        host_request_first_response_histogram.labels(host_gender, surfer_gender, response_type).observe(
            (now() - host_request.conversation.created).total_seconds()
        )


def check_request_text(text: str, is_public_trip_offer: bool, context: CouchersContext) -> str:
    min_length, error_code = (
        (PUBLIC_TRIP_OFFER_MIN_LENGTH_UTF16, "public_trip_offer_too_short")
        if is_public_trip_offer
        else (HOST_REQUEST_MIN_LENGTH_UTF16, "host_request_too_short2")
    )
    text = strip_text(text)
    if utf16_length(text) < min_length:
        context.abort_with_error_code(
            grpc.StatusCode.INVALID_ARGUMENT,
            error_code,
            substitutions={"count": min_length},
        )
    return text


def check_stay_dates(
    from_date_str: str, to_date_str: str, timezone: str | None, context: CouchersContext
) -> tuple[date, date]:
    from_date = parse_date(from_date_str)
    to_date = parse_date(to_date_str)

    if not from_date or not to_date:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_date")

    # the dates are in the timezone at the location of the stay
    today = today_in_timezone(timezone or "Etc/UTC")

    # request starts from the past
    if from_date < today:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "date_from_before_today")

    # from_date is not >= to_date
    if from_date >= to_date:
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "date_from_after_to")

    # No need to check today > to_date

    if from_date - today > timedelta(days=365):
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "date_from_after_one_year")

    if to_date - from_date > timedelta(days=365):
        context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "date_to_after_one_year")

    return from_date, to_date


def check_host_request_rate_limit(session: Session, context: CouchersContext) -> None:
    # Check if user has been sending host requests excessively
    if process_rate_limits_and_check_abort(
        session=session, user_id=context.user_id, action=RateLimitAction.host_request
    ):
        context.abort_with_error_code(
            grpc.StatusCode.RESOURCE_EXHAUSTED,
            "host_request_rate_limit2",
            substitutions={"count": RATE_LIMIT_HOURS},
        )


def create_host_request(
    session: Session,
    context: CouchersContext,
    *,
    surfer_user: User,
    host_user: User,
    from_date: date,
    to_date: date,
    text: str,
    public_trip_id: int | None,
) -> HostRequest:
    """
    Creates a validated host request, or an offer to host if public_trip_id is set, and notifies the recipient.
    """
    proposal_kind = StayProposalKind.request if public_trip_id is None else StayProposalKind.invitation
    # an offer on a public trip is initiated by the host, otherwise the surfer initiates
    initiator, recipient = (
        (surfer_user, host_user) if proposal_kind == StayProposalKind.request else (host_user, surfer_user)
    )
    assert initiator.id == context.user_id

    conversation = Conversation()
    session.add(conversation)
    session.flush()

    session.add(
        Message(
            conversation_id=conversation.id,
            author_id=initiator.id,
            message_type=MessageType.chat_created,
        )
    )

    message = Message(
        conversation_id=conversation.id,
        author_id=initiator.id,
        text=text,
        message_type=MessageType.text,
    )
    session.add(message)
    session.flush()

    # Create moderation state for UMS (starts as SHADOWED)
    moderation_state = create_moderation(
        session=session,
        object_type=ModerationObjectType.host_request,
        object_id=conversation.id,
        creator_user_id=initiator.id,
    )

    host_request = HostRequest(
        conversation_id=conversation.id,
        initiator_user_id=initiator.id,
        recipient_user_id=recipient.id,
        moderation_state_id=moderation_state.id,
        from_date=from_date,
        to_date=to_date,
        status=HostRequestStatus.pending,
        initiator_last_seen_message_id=message.id,
        hosting_city=host_user.city,
        hosting_location=host_user.geom,
        hosting_radius=host_user.geom_radius,
        proposal_kind=proposal_kind,
        public_trip_id=public_trip_id,
    )
    session.add(host_request)
    session.flush()

    recipient_context = make_notification_user_context(user_id=recipient.id)
    notify(
        session,
        user_id=recipient.id,
        topic_action=NotificationTopicAction.host_request__create,
        key=str(host_request.conversation_id),
        data=notification_data_pb2.StayCreate(
            host_request=host_request_to_pb(host_request, session, recipient_context),
            initiator=user_model_to_pb(initiator, session, recipient_context),
            text=text,
        ),
        moderation_state_id=moderation_state.id,
    )

    # the host request metrics assume the sender is the surfer, which is backwards on a public trip offer
    if proposal_kind == StayProposalKind.request:
        host_requests_sent_counter.labels(initiator.gender, recipient.gender).inc()
        account_age_on_host_request_create_histogram.labels(surfer_user.gender, host_user.gender).observe(
            (now() - initiator.joined).total_seconds()
        )
    else:
        public_trip_offers_sent_counter.labels(initiator.gender, recipient.gender).inc()
    sent_messages_counter.labels(initiator.gender, "host request send").inc()
    log_event(
        context,
        session,
        "host_request.created",
        {
            "host_request_id": host_request.conversation_id,
            "surfer_id": surfer_user.id,
            "host_id": host_user.id,
            "surfer_gender": surfer_user.gender,
            "host_gender": host_user.gender,
            "city": host_user.city,
            "from_date": str(from_date),
            "to_date": str(to_date),
            "nights": (to_date - from_date).days,
            "proposal_kind": proposal_kind.name,
            "public_trip_id": public_trip_id,
        },
    )

    return host_request


class Requests(requests_pb2_grpc.RequestsServicer):
    def CreateHostRequest(
        self, request: requests_pb2.CreateHostRequestReq, context: CouchersContext, session: Session
    ) -> requests_pb2.CreateHostRequestRes:
        user = session.execute(select(User).where(User.id == context.user_id)).scalar_one()
        if not has_completed_profile(session, user):
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "incomplete_profile_send_request")

        if request.host_user_id == context.user_id:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "cant_request_self")

        # just to check host exists and is visible
        host = session.execute(
            select(User).where(users_visible(context, User)).where(User.id == request.host_user_id)
        ).scalar_one_or_none()
        if not host:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "user_not_found")

        from_date, to_date = check_stay_dates(request.from_date, request.to_date, host.timezone, context)
        text = check_request_text(request.text, is_public_trip_offer=False, context=context)
        check_host_request_rate_limit(session, context)

        # Offers on public trips are deduplicated per trip instead
        recent_request = session.execute(
            select(HostRequest.conversation_id)
            .join(Conversation, HostRequest.conversation_id == Conversation.id)
            .where(HostRequest.initiator_user_id == context.user_id)
            .where(HostRequest.recipient_user_id == host.id)
            .where(HostRequest.proposal_kind == StayProposalKind.request)
            .where(Conversation.created >= now() - timedelta(hours=HOST_REQUEST_DUPLICATE_WINDOW_HOURS))
            # overlapping nights, so back-to-back stays are still allowed
            .where(HostRequest.from_date < to_date)
            .where(HostRequest.to_date > from_date)
            .limit(1)
        ).scalar_one_or_none()
        if recent_request is not None:
            context.abort_with_error_code(
                grpc.StatusCode.FAILED_PRECONDITION,
                "duplicate_host_request",
                substitutions={"count": HOST_REQUEST_DUPLICATE_WINDOW_HOURS},
            )

        host_request = create_host_request(
            session,
            context,
            surfer_user=user,
            host_user=host,
            from_date=from_date,
            to_date=to_date,
            text=text,
            public_trip_id=None,
        )

        return requests_pb2.CreateHostRequestRes(host_request_id=host_request.conversation_id)

    def GetHostRequest(
        self, request: requests_pb2.GetHostRequestReq, context: CouchersContext, session: Session
    ) -> requests_pb2.HostRequest:
        host_request = _get_visible_participating_host_request(request.host_request_id, session, context)

        return host_request_to_pb(host_request, session, context)

    # TODO(#7722): remove after FE migrates to ListMessageThreads
    def ListHostRequests(
        self, request: requests_pb2.ListHostRequestsReq, context: CouchersContext, session: Session
    ) -> requests_pb2.ListHostRequestsRes:
        if request.only_sent and request.only_received:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "host_request_sent_or_received")

        pagination = request.number if request.number > 0 else DEFAULT_PAGINATION_LENGTH
        pagination = min(pagination, MAX_PAGE_SIZE)

        # By outer joining messages on itself where the second id is bigger, only the highest IDs will have
        # none as message_2.id. So just filter for these to get the highest messages only.
        # See https://stackoverflow.com/a/27802817/6115336
        message_2 = aliased(Message)
        statement = where_moderated_content_visible(
            where_users_column_visible(
                where_users_column_visible(
                    select(
                        Message,
                        HostRequest,
                        Conversation,
                        unseen_host_request_message_count(context.user_id).label("unseen_message_count"),
                    )
                    .outerjoin(
                        message_2, and_(Message.conversation_id == message_2.conversation_id, Message.id < message_2.id)
                    )
                    .join(HostRequest, HostRequest.conversation_id == Message.conversation_id)
                    .join(Conversation, Conversation.id == HostRequest.conversation_id),
                    context,
                    HostRequest.initiator_user_id,
                ),
                context,
                HostRequest.recipient_user_id,
            ),
            context,
            HostRequest,
            is_list_operation=True,
        ).where(message_2.id == None)

        sort_by_from_date = request.sort_by == requests_pb2.HOST_REQUEST_SORT_BY_FROM_DATE

        if sort_by_from_date:
            if request.page_token:
                token_date_str, token_conv_id_str = request.page_token.split(":")
                token_date = parse_date(token_date_str)
                token_conv_id = int(token_conv_id_str)
                statement = statement.where(
                    or_(
                        HostRequest.from_date > token_date,
                        and_(
                            HostRequest.from_date == token_date,
                            HostRequest.conversation_id > token_conv_id,
                        ),
                    )
                )
        else:
            if request.page_token:
                statement = statement.where(Message.id < int(request.page_token))

        # filter by stay role, so a public-trip offer (started by the host) lands on the right side
        if request.only_sent:
            statement = statement.where(HostRequest.surfer_user_id == context.user_id)
        elif request.only_received:
            statement = statement.where(HostRequest.host_user_id == context.user_id)
        elif request.HasField("only_archived"):
            statement = statement.where(
                or_(
                    and_(
                        HostRequest.initiator_user_id == context.user_id,
                        HostRequest.is_initiator_archived == request.only_archived,
                    ),
                    and_(
                        HostRequest.recipient_user_id == context.user_id,
                        HostRequest.is_recipient_archived == request.only_archived,
                    ),
                )
            )
        else:
            statement = statement.where(
                or_(HostRequest.recipient_user_id == context.user_id, HostRequest.initiator_user_id == context.user_id)
            )

        # TODO: I considered having the latest control message be the single source of truth for
        #  the HostRequest.status, but decided against it because of this filter.
        #  Another possibility is to filter in the python instead of SQL, but that's slower
        if request.only_active:
            statement = statement.where(
                or_(
                    HostRequest.status == HostRequestStatus.pending,
                    HostRequest.status == HostRequestStatus.accepted,
                    HostRequest.status == HostRequestStatus.confirmed,
                )
            )
            statement = statement.where(HostRequest.end_time >= func.now())

        if request.status_in:
            statement = statement.where(HostRequest.status.in_([api2hostrequeststatus[s] for s in request.status_in]))

        if sort_by_from_date:
            statement = statement.order_by(HostRequest.from_date.asc(), HostRequest.conversation_id.asc())
        else:
            statement = statement.order_by(Message.id.desc())
        statement = statement.limit(pagination + 1)
        results = session.execute(statement).all()

        host_requests = []
        for result in results[:pagination]:
            lat, lng = get_coordinates(result.HostRequest.hosting_location)
            host_requests.append(
                requests_pb2.HostRequest(
                    host_request_id=result.HostRequest.conversation_id,
                    surfer_user_id=result.HostRequest.surfer_user_id,
                    host_user_id=result.HostRequest.host_user_id,
                    status=hostrequeststatus2api[result.HostRequest.status],
                    created=Timestamp_from_datetime(result.Conversation.created),
                    from_date=date_to_api(result.HostRequest.from_date),
                    to_date=date_to_api(result.HostRequest.to_date),
                    timezone=result.HostRequest.timezone,
                    last_seen_message_id=(
                        result.HostRequest.initiator_last_seen_message_id
                        if context.user_id == result.HostRequest.initiator_user_id
                        else result.HostRequest.recipient_last_seen_message_id
                    ),
                    latest_message=message_to_pb(result.Message),
                    hosting_city=result.HostRequest.hosting_city,
                    hosting_lat=lat,
                    hosting_lng=lng,
                    hosting_radius=result.HostRequest.hosting_radius,
                    public_trip_id=result.HostRequest.public_trip_id,
                    unseen_message_count=result.unseen_message_count,
                )
            )

        no_more = len(results) <= pagination

        if len(results) > pagination:
            if sort_by_from_date:
                last = results[pagination - 1]
                next_page_token = f"{date_to_api(last.HostRequest.from_date)}:{last.HostRequest.conversation_id}"
            else:
                next_page_token = str(min(g.Message.id for g in results[:pagination]))
        else:
            next_page_token = None

        return requests_pb2.ListHostRequestsRes(
            next_page_token=next_page_token, no_more=no_more, host_requests=host_requests
        )

    def ListStays(
        self, request: requests_pb2.ListStaysReq, context: CouchersContext, session: Session
    ) -> requests_pb2.ListStaysRes:
        if request.role == requests_pb2.STAY_ROLE_HOSTING:
            role_column = HostRequest.host_user_id
        elif request.role == requests_pb2.STAY_ROLE_SURFING:
            role_column = HostRequest.surfer_user_id
        else:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_stay_role")

        page_size = min(MAX_PAGE_SIZE, request.page_size or DEFAULT_PAGINATION_LENGTH)

        statement = where_moderated_content_visible(
            where_users_column_visible(
                where_users_column_visible(select(HostRequest), context, HostRequest.initiator_user_id),
                context,
                HostRequest.recipient_user_id,
            ),
            context,
            HostRequest,
            is_list_operation=True,
        ).where(
            role_column == context.user_id,
            HostRequest.status.in_([HostRequestStatus.accepted, HostRequestStatus.confirmed]),
            HostRequest.end_time >= func.now(),
        )

        if request.page_token:
            token_date, token_id = date_id_from_page_token(request.page_token)
            statement = statement.where(
                or_(
                    HostRequest.from_date > token_date,
                    and_(HostRequest.from_date == token_date, HostRequest.conversation_id > token_id),
                )
            )

        host_requests = (
            session.execute(statement.order_by(HostRequest.from_date, HostRequest.conversation_id).limit(page_size + 1))
            .scalars()
            .all()
        )

        next_page_token = ""
        if len(host_requests) > page_size:
            last = host_requests[page_size - 1]
            next_page_token = date_id_to_page_token(last.from_date, last.conversation_id)

        return requests_pb2.ListStaysRes(
            host_requests=[
                host_request_to_pb(host_request, session, context) for host_request in host_requests[:page_size]
            ],
            next_page_token=next_page_token,
        )

    def RespondHostRequest(
        self, request: requests_pb2.RespondHostRequestReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        def count_host_response(host_request: HostRequest, other_user_id: int, response_type: str) -> None:
            user_gender = session.execute(select(User.gender).where(User.id == context.user_id)).scalar_one()
            other_gender = session.execute(select(User.gender).where(User.id == other_user_id)).scalar_one()
            # the response types assume the recipient is the host, which is backwards on a public trip offer
            if host_request.proposal_kind == StayProposalKind.request:
                host_request_responses_counter.labels(user_gender, other_gender, response_type).inc()
            sent_messages_counter.labels(user_gender, "host request response").inc()

        host_request = _get_visible_participating_host_request(request.host_request_id, session, context)

        if request.status == messages_pb2.HOST_REQUEST_STATUS_PENDING:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "invalid_host_request_status")

        if host_request.end_time < now():
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "host_request_in_past")

        control_message = Message(
            message_type=MessageType.host_request_status_changed,
            conversation_id=host_request.conversation_id,
            author_id=context.user_id,
        )

        if request.status == messages_pb2.HOST_REQUEST_STATUS_ACCEPTED:
            # only host can accept
            if context.user_id != host_request.recipient_user_id:
                context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "not_the_host")
            # can't accept a cancelled or confirmed request (only decline), or already accepted
            if (
                host_request.status == HostRequestStatus.cancelled
                or host_request.status == HostRequestStatus.confirmed
                or host_request.status == HostRequestStatus.accepted
            ):
                context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "invalid_host_request_status")
            _possibly_observe_first_response_time(session, host_request, context.user_id, "accepted")
            control_message.host_request_status_target = HostRequestStatus.accepted
            host_request.status = HostRequestStatus.accepted
            session.flush()

            recipient_context = make_notification_user_context(user_id=host_request.initiator_user_id)
            notify(
                session,
                user_id=host_request.initiator_user_id,
                topic_action=NotificationTopicAction.host_request__accept,
                key=str(host_request.conversation_id),
                data=notification_data_pb2.StayAccept(
                    host_request=host_request_to_pb(host_request, session, recipient_context),
                    recipient=user_model_to_pb(host_request.recipient, session, recipient_context),
                ),
                moderation_state_id=host_request.moderation_state_id,
            )

            count_host_response(host_request, host_request.initiator_user_id, "accepted")
            log_event(
                context,
                session,
                "host_request.accepted",
                {
                    "host_request_id": host_request.conversation_id,
                    "surfer_id": host_request.surfer_user_id,
                    "host_id": host_request.host_user_id,
                    "surfer_gender": host_request.surfer.gender,
                    "host_gender": host_request.host.gender,
                    "from_date": str(host_request.from_date),
                    "to_date": str(host_request.to_date),
                    "host_city": host_request.hosting_city,
                    "proposal_kind": host_request.proposal_kind.name,
                },
            )

        if request.status == messages_pb2.HOST_REQUEST_STATUS_DECLINED:
            # only host can decline
            if context.user_id != host_request.recipient_user_id:
                context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "invalid_host_request_status")
            # can't decline a cancelled or already declined request
            if host_request.status == HostRequestStatus.cancelled or host_request.status == HostRequestStatus.declined:
                context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "invalid_host_request_status")
            _possibly_observe_first_response_time(session, host_request, context.user_id, "rejected")
            control_message.host_request_status_target = HostRequestStatus.declined
            host_request.status = HostRequestStatus.declined
            session.flush()

            recipient_context = make_notification_user_context(user_id=host_request.initiator_user_id)
            notify(
                session,
                user_id=host_request.initiator_user_id,
                topic_action=NotificationTopicAction.host_request__reject,
                key=str(host_request.conversation_id),
                data=notification_data_pb2.StayReject(
                    host_request=host_request_to_pb(host_request, session, recipient_context),
                    recipient=user_model_to_pb(host_request.recipient, session, recipient_context),
                ),
                moderation_state_id=host_request.moderation_state_id,
            )

            count_host_response(host_request, host_request.initiator_user_id, "rejected")

            log_event(
                context,
                session,
                "host_request.rejected",
                {
                    "host_request_id": host_request.conversation_id,
                    "surfer_id": host_request.surfer_user_id,
                    "host_id": host_request.host_user_id,
                    "surfer_gender": host_request.surfer.gender,
                    "host_gender": host_request.host.gender,
                    "from_date": str(host_request.from_date),
                    "to_date": str(host_request.to_date),
                    "host_city": host_request.hosting_city,
                    "proposal_kind": host_request.proposal_kind.name,
                },
            )

        if request.status == messages_pb2.HOST_REQUEST_STATUS_CONFIRMED:
            # only surfer can confirm
            if context.user_id != host_request.initiator_user_id:
                context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "invalid_host_request_status")
            # can only confirm an accepted request
            if host_request.status != HostRequestStatus.accepted:
                context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "invalid_host_request_status")
            control_message.host_request_status_target = HostRequestStatus.confirmed
            host_request.status = HostRequestStatus.confirmed
            session.flush()

            recipient_context = make_notification_user_context(user_id=host_request.recipient_user_id)
            notify(
                session,
                user_id=host_request.recipient_user_id,
                topic_action=NotificationTopicAction.host_request__confirm,
                key=str(host_request.conversation_id),
                data=notification_data_pb2.StayConfirm(
                    host_request=host_request_to_pb(host_request, session, recipient_context),
                    initiator=user_model_to_pb(host_request.initiator, session, recipient_context),
                ),
                moderation_state_id=host_request.moderation_state_id,
            )

            count_host_response(host_request, host_request.recipient_user_id, "confirmed")
            log_event(
                context,
                session,
                "host_request.confirmed",
                {
                    "host_request_id": host_request.conversation_id,
                    "surfer_id": host_request.surfer_user_id,
                    "host_id": host_request.host_user_id,
                    "surfer_gender": host_request.surfer.gender,
                    "host_gender": host_request.host.gender,
                    "from_date": str(host_request.from_date),
                    "to_date": str(host_request.to_date),
                    "host_city": host_request.hosting_city,
                    "proposal_kind": host_request.proposal_kind.name,
                },
            )

        if request.status == messages_pb2.HOST_REQUEST_STATUS_CANCELLED:
            # only surfer can cancel
            if context.user_id != host_request.initiator_user_id:
                context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "invalid_host_request_status")
            # can't' cancel an already cancelled or declined request
            if host_request.status == HostRequestStatus.declined or host_request.status == HostRequestStatus.cancelled:
                context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "invalid_host_request_status")
            control_message.host_request_status_target = HostRequestStatus.cancelled
            host_request.status = HostRequestStatus.cancelled
            session.flush()

            recipient_context = make_notification_user_context(user_id=host_request.recipient_user_id)
            notify(
                session,
                user_id=host_request.recipient_user_id,
                topic_action=NotificationTopicAction.host_request__cancel,
                key=str(host_request.conversation_id),
                data=notification_data_pb2.StayCancel(
                    host_request=host_request_to_pb(host_request, session, recipient_context),
                    initiator=user_model_to_pb(host_request.initiator, session, recipient_context),
                ),
                moderation_state_id=host_request.moderation_state_id,
            )

            count_host_response(host_request, host_request.recipient_user_id, "cancelled")
            log_event(
                context,
                session,
                "host_request.cancelled",
                {
                    "host_request_id": host_request.conversation_id,
                    "surfer_id": host_request.surfer_user_id,
                    "host_id": host_request.host_user_id,
                    "surfer_gender": host_request.surfer.gender,
                    "host_gender": host_request.host.gender,
                    "from_date": str(host_request.from_date),
                    "to_date": str(host_request.to_date),
                    "host_city": host_request.hosting_city,
                    "proposal_kind": host_request.proposal_kind.name,
                },
            )

        session.add(control_message)

        text = strip_text(request.text)
        if text:
            latest_message = Message(
                conversation_id=host_request.conversation_id,
                text=text,
                author_id=context.user_id,
                message_type=MessageType.text,
            )

            session.add(latest_message)
        else:
            latest_message = control_message

        session.flush()

        if host_request.initiator_user_id == context.user_id:
            host_request.initiator_last_seen_message_id = latest_message.id
        else:
            host_request.recipient_last_seen_message_id = latest_message.id
        session.commit()

        return empty_pb2.Empty()

    def ChangeHostRequestDates(
        self, request: requests_pb2.ChangeHostRequestDatesReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        if not context.get_boolean_value("stay_date_changes_enabled", default=False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "stay_date_changes_disabled")

        host_request = _get_visible_participating_host_request(request.host_request_id, session, context)

        # Only the initiator can change the dates. The recipient must ask them to.
        if host_request.initiator_user_id != context.user_id:
            context.abort_with_error_code(grpc.StatusCode.PERMISSION_DENIED, "stay_date_change_not_initiator")

        # TODO(#10476): support public trip offers
        if host_request.proposal_kind == StayProposalKind.invitation:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "stay_date_change_public_trip")

        if host_request.status != HostRequestStatus.pending:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "stay_date_change_not_pending")

        if host_request.start_time <= now():
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "stay_date_change_already_started")

        new_from_date, new_to_date = check_stay_dates(
            request.from_date, request.to_date, host_request.timezone, context
        )

        old_from_date, old_to_date = host_request.from_date, host_request.to_date
        if (new_from_date, new_to_date) == (old_from_date, old_to_date):
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "stay_date_change_same_dates")

        host_request.from_date = new_from_date
        host_request.to_date = new_to_date
        session.flush()

        # TODO(#10479): add a control message to the conversation

        recipient_context = make_notification_user_context(user_id=host_request.recipient_user_id)
        notify(
            session,
            user_id=host_request.recipient_user_id,
            topic_action=NotificationTopicAction.host_request__change_dates,
            key="",
            data=notification_data_pb2.StayChangeDates(
                host_request=host_request_to_pb(host_request, session, recipient_context),
                initiator=user_model_to_pb(host_request.initiator, session, recipient_context),
                old_from_date=date_to_api(old_from_date),
                old_to_date=date_to_api(old_to_date),
            ),
            moderation_state_id=host_request.moderation_state_id,
        )

        log_event(
            context,
            session,
            "host_request.dates_changed",
            {
                "host_request_id": host_request.conversation_id,
                "surfer_id": host_request.surfer_user_id,
                "host_id": host_request.host_user_id,
                "surfer_gender": host_request.surfer.gender,
                "host_gender": host_request.host.gender,
                "old_from_date": str(old_from_date),
                "old_to_date": str(old_to_date),
                "from_date": str(new_from_date),
                "to_date": str(new_to_date),
                "host_city": host_request.hosting_city,
                "proposal_kind": host_request.proposal_kind.name,
            },
        )

        return empty_pb2.Empty()

    def GetHostRequestMessages(
        self, request: requests_pb2.GetHostRequestMessagesReq, context: CouchersContext, session: Session
    ) -> requests_pb2.GetHostRequestMessagesRes:
        host_request = session.execute(
            where_moderated_content_visible(select(HostRequest), context, HostRequest, is_list_operation=False).where(
                HostRequest.conversation_id == request.host_request_id
            )
        ).scalar_one_or_none()

        if not host_request:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "host_request_not_found")

        if host_request.initiator_user_id != context.user_id and host_request.recipient_user_id != context.user_id:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "host_request_not_found")

        pagination = request.number if request.number > 0 else DEFAULT_PAGINATION_LENGTH
        pagination = min(pagination, MAX_PAGE_SIZE)

        messages = (
            session.execute(
                select(Message)
                .where(Message.conversation_id == host_request.conversation_id)
                .where(or_(Message.id < request.last_message_id, to_bool(request.last_message_id == 0)))
                .order_by(Message.id.desc())
                .limit(pagination + 1)
            )
            .scalars()
            .all()
        )

        no_more = len(messages) <= pagination

        last_message_id = min(m.id if m else 1 for m in messages[:pagination]) if len(messages) > 0 else 0

        return requests_pb2.GetHostRequestMessagesRes(
            last_message_id=last_message_id,
            no_more=no_more,
            messages=[message_to_pb(message) for message in messages[:pagination]],
        )

    def SendHostRequestMessage(
        self, request: requests_pb2.SendHostRequestMessageReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        text = strip_text(request.text)
        if not text:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_message")
        host_request = session.execute(
            where_moderated_content_visible(select(HostRequest), context, HostRequest, is_list_operation=False).where(
                HostRequest.conversation_id == request.host_request_id
            )
        ).scalar_one_or_none()

        if not host_request:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "host_request_not_found")

        if host_request.initiator_user_id != context.user_id and host_request.recipient_user_id != context.user_id:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "host_request_not_found")

        if host_request.recipient_user_id == context.user_id:
            _possibly_observe_first_response_time(session, host_request, context.user_id, "message")

        message = Message(
            conversation_id=host_request.conversation_id,
            author_id=context.user_id,
            message_type=MessageType.text,
            text=text,
        )

        session.add(message)
        session.flush()

        if host_request.initiator_user_id == context.user_id:
            host_request.initiator_last_seen_message_id = message.id

            recipient_context = make_notification_user_context(user_id=host_request.recipient_user_id)
            notify(
                session,
                user_id=host_request.recipient_user_id,
                topic_action=NotificationTopicAction.host_request__message,
                key=str(host_request.conversation_id),
                data=notification_data_pb2.StayMessage(
                    host_request=host_request_to_pb(host_request, session, recipient_context),
                    counterparty=user_model_to_pb(host_request.initiator, session, recipient_context),
                    text=text,
                    counterparty_is_initiator=True,
                ),
                moderation_state_id=host_request.moderation_state_id,
            )

        else:
            host_request.recipient_last_seen_message_id = message.id

            recipient_context = make_notification_user_context(user_id=host_request.initiator_user_id)
            notify(
                session,
                user_id=host_request.initiator_user_id,
                topic_action=NotificationTopicAction.host_request__message,
                key=str(host_request.conversation_id),
                data=notification_data_pb2.StayMessage(
                    host_request=host_request_to_pb(host_request, session, recipient_context),
                    counterparty=user_model_to_pb(host_request.recipient, session, recipient_context),
                    text=text,
                    counterparty_is_initiator=False,
                ),
                moderation_state_id=host_request.moderation_state_id,
            )

        session.commit()

        user_gender = session.execute(select(User.gender).where(User.id == context.user_id)).scalar_one()
        sent_messages_counter.labels(user_gender, "host request").inc()
        log_event(
            context,
            session,
            "host_request.message_sent",
            {
                "host_request_id": host_request.conversation_id,
                "surfer_id": host_request.surfer_user_id,
                "host_id": host_request.host_user_id,
                "role": "host" if context.user_id == host_request.host_user_id else "surfer",
                "host_city": host_request.hosting_city,
                "proposal_kind": host_request.proposal_kind.name,
            },
        )

        return empty_pb2.Empty()

    def GetHostRequestUpdates(
        self, request: requests_pb2.GetHostRequestUpdatesReq, context: CouchersContext, session: Session
    ) -> requests_pb2.GetHostRequestUpdatesRes:
        if request.only_sent and request.only_received:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "host_request_sent_or_received")

        if request.newest_message_id == 0:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_message")

        if not session.execute(select(Message).where(Message.id == request.newest_message_id)).scalar_one_or_none():
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_message")

        pagination = request.number if request.number > 0 else DEFAULT_PAGINATION_LENGTH
        pagination = min(pagination, MAX_PAGE_SIZE)

        statement = where_moderated_content_visible(
            select(
                Message,
                HostRequest.status.label("host_request_status"),
                HostRequest.conversation_id.label("host_request_id"),
            )
            .join(HostRequest, HostRequest.conversation_id == Message.conversation_id)
            .where(Message.id > request.newest_message_id),
            context,
            HostRequest,
            is_list_operation=False,
        )

        if request.only_sent:
            statement = statement.where(HostRequest.initiator_user_id == context.user_id)
        elif request.only_received:
            statement = statement.where(HostRequest.recipient_user_id == context.user_id)
        else:
            statement = statement.where(
                or_(HostRequest.recipient_user_id == context.user_id, HostRequest.initiator_user_id == context.user_id)
            )

        statement = statement.order_by(Message.id.asc()).limit(pagination + 1)
        res = session.execute(statement).all()

        no_more = len(res) <= pagination

        last_message_id = min(m.Message.id if m else 1 for m in res[:pagination]) if len(res) > 0 else 0  # TODO

        return requests_pb2.GetHostRequestUpdatesRes(
            no_more=no_more,
            updates=[
                requests_pb2.HostRequestUpdate(
                    host_request_id=result.host_request_id,
                    status=hostrequeststatus2api[result.host_request_status],
                    message=message_to_pb(result.Message),
                )
                for result in res[:pagination]
            ],
        )

    def MarkLastSeenHostRequest(
        self, request: requests_pb2.MarkLastSeenHostRequestReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        host_request = session.execute(
            where_moderated_content_visible(select(HostRequest), context, HostRequest, is_list_operation=False).where(
                HostRequest.conversation_id == request.host_request_id
            )
        ).scalar_one_or_none()

        if not host_request:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "host_request_not_found")

        if host_request.initiator_user_id != context.user_id and host_request.recipient_user_id != context.user_id:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "host_request_not_found")

        if host_request.initiator_user_id == context.user_id:
            if not host_request.initiator_last_seen_message_id <= request.last_seen_message_id:
                context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "cant_unsee_messages")
            previous_last_seen_message_id = host_request.initiator_last_seen_message_id
            host_request.initiator_last_seen_message_id = request.last_seen_message_id
        else:
            if not host_request.recipient_last_seen_message_id <= request.last_seen_message_id:
                context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "cant_unsee_messages")
            previous_last_seen_message_id = host_request.recipient_last_seen_message_id
            host_request.recipient_last_seen_message_id = request.last_seen_message_id

        log_event(
            context,
            session,
            "messages.marked_seen",
            {
                "reason": "host_request_read",
                "host_request_id": host_request.conversation_id,
                "previous_last_seen_message_id": previous_last_seen_message_id,
                "last_seen_message_id": request.last_seen_message_id,
            },
        )

        mark_notifications_seen(
            session,
            user_id=context.user_id,
            topic_actions_and_keys=[
                (HOST_REQUEST_NOTIFICATION_TOPIC_ACTIONS, [str(host_request.conversation_id)]),
            ],
        )

        session.commit()
        return empty_pb2.Empty()

    def SetHostRequestArchiveStatus(
        self, request: requests_pb2.SetHostRequestArchiveStatusReq, context: CouchersContext, session: Session
    ) -> requests_pb2.SetHostRequestArchiveStatusRes:
        host_request = session.execute(
            where_moderated_content_visible(select(HostRequest), context, HostRequest, is_list_operation=False)
            .where(HostRequest.conversation_id == request.host_request_id)
            .where(
                or_(HostRequest.initiator_user_id == context.user_id, HostRequest.recipient_user_id == context.user_id)
            )
        ).scalar_one_or_none()

        if not host_request:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "host_request_not_found")

        if context.user_id == host_request.initiator_user_id:
            host_request.is_initiator_archived = request.is_archived
        else:
            host_request.is_recipient_archived = request.is_archived

        return requests_pb2.SetHostRequestArchiveStatusRes(
            host_request_id=host_request.conversation_id,
            is_archived=request.is_archived,
        )

    def GetResponseRate(
        self, request: requests_pb2.GetResponseRateReq, context: CouchersContext, session: Session
    ) -> requests_pb2.GetResponseRateRes:
        user_res = session.execute(
            select(User.id, UserResponseRate)
            .outerjoin(UserResponseRate, UserResponseRate.user_id == User.id)
            .where(users_visible(context, User))
            .where(User.id == request.user_id)
        ).one_or_none()

        # if user doesn't exist, return None
        if not user_res:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "user_not_found")

        user, response_rates = user_res
        return requests_pb2.GetResponseRateRes(**response_rate_to_pb(response_rates))

    def SendHostRequestFeedback(
        self, request: requests_pb2.SendHostRequestFeedbackReq, context: CouchersContext, session: Session
    ) -> empty_pb2.Empty:
        decline_reason = strip_text(request.decline_reason)
        host_request = session.execute(
            where_moderated_content_visible(select(HostRequest), context, HostRequest, is_list_operation=False)
            .where(HostRequest.conversation_id == request.host_request_id)
            .where(HostRequest.recipient_user_id == context.user_id)
            # public-trip offers don't take feedback
            .where(HostRequest.proposal_kind == StayProposalKind.request)
        ).scalar_one_or_none()

        if not host_request:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "host_request_not_found")

        feedback = session.execute(
            select(HostRequestFeedback)
            .where(HostRequestFeedback.host_request_id == host_request.conversation_id)
            .where(HostRequestFeedback.from_user_id == context.user_id)
        ).scalar_one_or_none()

        if feedback:
            context.abort_with_error_code(grpc.StatusCode.FAILED_PRECONDITION, "already_left_host_request_feedback")

        quality = hostrequestquality2sql.get(request.host_request_quality)
        session.add(
            HostRequestFeedback(
                host_request_id=host_request.conversation_id,
                from_user_id=host_request.recipient_user_id,
                to_user_id=host_request.initiator_user_id,
                request_quality=quality,
                decline_reason=decline_reason,
            )
        )
        log_event(
            context,
            session,
            "host_request.feedback_submitted",
            {
                "host_request_id": host_request.conversation_id,
                "surfer_id": host_request.surfer_user_id,
                "host_id": host_request.host_user_id,
                "request_quality": quality.name if quality else None,
                "has_decline_reason": bool(decline_reason),
                "host_city": host_request.hosting_city,
                "proposal_kind": host_request.proposal_kind.name,
            },
        )

        return empty_pb2.Empty()
