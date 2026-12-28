import gc
import threading
import time
from collections import deque
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from typing import Any, cast

from opentelemetry import trace
from prometheus_client import (
    CONTENT_TYPE_LATEST,
    CollectorRegistry,
    Counter,
    Gauge,
    Histogram,
    exposition,
    generate_latest,
    multiprocess,
)
from prometheus_client.registry import CollectorRegistry
from sqlalchemy import Engine, and_, select
from sqlalchemy.pool import QueuePool
from sqlalchemy.sql import distinct, func
from sqlalchemy.sql.elements import ColumnElement
from sqlalchemy.sql.selectable import Select

from couchers import experimentation
from couchers.config import config
from couchers.db import session_scope
from couchers.helpers.community_checks import RULES as COMMUNITY_ISSUE_RULES
from couchers.helpers.completed_profile import has_completed_profile_expression
from couchers.materialized_views import ClusterSubscriptionCount
from couchers.middleware.perf import PerfResult
from couchers.models import (
    BackgroundJob,
    ClientPlatform,
    Cluster,
    CommunityCheckRun,
    CommunityIssue,
    CommunityIssuePriority,
    EventOccurrenceAttendee,
    HostingStatus,
    HostRequest,
    Message,
    Node,
    NodeType,
    NonvisibleUserAccessType,
    NonvisibleUserState,
    Reference,
    SessionTouch,
    StayProposalKind,
    User,
    UserActivity,
)
from couchers.models.moderation import (
    ModerationAction,
    ModerationObjectType,
    ModerationQueueItem,
    ModerationState,
    ModerationTrigger,
    ModerationVisibility,
)
from couchers.models.uploads import PhotoGalleryItem

tracer = trace.get_tracer(__name__)

registry: CollectorRegistry = CollectorRegistry()
multiprocess.MultiProcessCollector(registry)  # type: ignore[no-untyped-call]

_INF: float = float("inf")

# Dense from 1ms to ~300ms where most calls land, sparse out to 10min for long background jobs.
MACHINE_DURATION_SECONDS: tuple[float, ...] = (
    0.001,
    0.0025,
    0.005,
    0.0075,
    0.01,
    0.015,
    0.02,
    0.03,
    0.04,
    0.05,
    0.06,
    0.075,
    0.1,
    0.125,
    0.15,
    0.2,
    0.25,
    0.3,
    0.4,
    0.5,
    0.75,
    1.0,
    1.5,
    2.0,
    3.0,
    5.0,
    7.5,
    10.0,
    15.0,
    30.0,
    60,
    120,
    300,
    600,
    _INF,
)

start_time_gauge: Gauge = Gauge(
    "couchers_start_time_seconds",
    "Unix timestamp of when the process started",
    multiprocess_mode="max",
)
start_time_gauge.set(time.time())

commit_timestamp_gauge: Gauge = Gauge(
    "couchers_commit_timestamp_seconds",
    "Unix timestamp of the deployed commit, 0 if not a CI build",
    multiprocess_mode="max",
)
# left at its default of 0 when COMMIT_TIMESTAMP is empty (i.e. not a CI build)
if config.COMMIT_TIMESTAMP:
    commit_timestamp_gauge.set(datetime.fromisoformat(config.COMMIT_TIMESTAMP).timestamp())

jobs_duration_histogram: Histogram = Histogram(
    "couchers_background_jobs_seconds",
    "Durations of background jobs",
    labelnames=["job", "status", "attempt", "exception"],
    buckets=MACHINE_DURATION_SECONDS,
)


def observe_in_jobs_duration_histogram(
    job_type: str, job_state: str, try_count: int, exception_name: str, duration_s: float
) -> None:
    jobs_duration_histogram.labels(job_type, job_state, str(try_count), exception_name).observe(duration_s)


jobs_queued_histogram: Histogram = Histogram(
    "couchers_background_jobs_queued_seconds",
    "Time background job spent queued before being picked up",
    labelnames=["priority"],
    buckets=(
        0.01,
        0.05,
        0.1,
        0.5,
        1.0,
        2.5,
        5.0,
        10,
        20,
        30,
        40,
        50,
        60,
        90,
        120,
        180,
        240,
        300,
        360,
        420,
        480,
        540,
        600,
        720,
        900,
        1800,
        3600,
        _INF,
    ),
)


servicer_duration_histogram: Histogram = Histogram(
    "couchers_servicer_duration_seconds",
    "Durations of processing gRPC calls",
    labelnames=["method", "logged_in", "code", "exception"],
    buckets=MACHINE_DURATION_SECONDS,
)


def observe_in_servicer_duration_histogram(
    method: str, user_id: Any, status_code: str, exception_type: str, duration_s: float
) -> None:
    servicer_duration_histogram.labels(method, user_id is not None, status_code, exception_type).observe(duration_s)


servicer_setup_errors_counter: Counter = Counter(
    "couchers_servicer_setup_errors_total",
    "Number of unexpected errors raised during gRPC interceptor setup, before the handler is invoked",
    labelnames=["method", "exception"],
)


def observe_in_servicer_setup_errors_counter(method: str, exception_type: str) -> None:
    servicer_setup_errors_counter.labels(method, exception_type).inc()


# Per-request resource accounting (see couchers/middleware/perf.py), labelled by method only to keep cardinality modest. The
# histogram _sum gives the cost rate per endpoint via rate() (DB-seconds/sec, CPU-seconds/sec); the buckets give the
# per-call distribution.
servicer_db_time_histogram: Histogram = Histogram(
    "couchers_servicer_db_time_seconds",
    "Time spent in DB cursor execution per gRPC call",
    labelnames=["method"],
    buckets=MACHINE_DURATION_SECONDS,
)
servicer_cpu_time_histogram: Histogram = Histogram(
    "couchers_servicer_cpu_seconds",
    "Backend thread CPU time per gRPC call",
    labelnames=["method"],
    buckets=MACHINE_DURATION_SECONDS,
)
# Fibonacci bucket boundaries: roughly exponential, good resolution for an unbounded value
servicer_db_query_count_histogram: Histogram = Histogram(
    "couchers_servicer_db_query_count",
    "Number of SQL statements executed per gRPC call",
    labelnames=["method"],
    buckets=(1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377, _INF),
)
servicer_db_write_query_count_histogram: Histogram = Histogram(
    "couchers_servicer_db_write_query_count",
    "Number of INSERT/UPDATE/DELETE statements executed per gRPC call",
    labelnames=["method"],
    buckets=(1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377, _INF),
)


def observe_in_servicer_perf_histograms(method: str, perf: PerfResult | None) -> None:
    if perf is None:
        return
    servicer_db_time_histogram.labels(method).observe(perf.db_time_ms / 1000)
    servicer_cpu_time_histogram.labels(method).observe(perf.cpu_ms / 1000)
    servicer_db_query_count_histogram.labels(method).observe(perf.db_query_count)
    servicer_db_write_query_count_histogram.labels(method).observe(perf.db_write_query_count)


# Auth/setup phase (everything before the handler body), same db-vs-cpu split as the handler-body histograms above.
servicer_setup_db_time_histogram: Histogram = Histogram(
    "couchers_servicer_setup_db_time_seconds",
    "Time spent in DB cursor execution during the auth/setup phase per gRPC call",
    labelnames=["method"],
    buckets=MACHINE_DURATION_SECONDS,
)
servicer_setup_cpu_time_histogram: Histogram = Histogram(
    "couchers_servicer_setup_cpu_seconds",
    "Backend thread CPU time during the auth/setup phase per gRPC call",
    labelnames=["method"],
    buckets=MACHINE_DURATION_SECONDS,
)


def observe_in_servicer_setup_histogram(method: str, perf: PerfResult | None) -> None:
    if perf is None:
        return
    servicer_setup_db_time_histogram.labels(method).observe(perf.db_time_ms / 1000)
    servicer_setup_cpu_time_histogram.labels(method).observe(perf.cpu_ms / 1000)


servicer_pool_wait_histogram: Histogram = Histogram(
    "couchers_servicer_pool_wait_seconds",
    "Time spent waiting to check out a DB connection from the pool per gRPC call",
    labelnames=["method"],
    buckets=MACHINE_DURATION_SECONDS,
)


def observe_in_servicer_pool_wait_histogram(method: str, pool_wait_s: float) -> None:
    servicer_pool_wait_histogram.labels(method).observe(pool_wait_s)


# Separate diagnostic, not part of the additive duration pie: "serialize" runs after the duration window closes.
servicer_serde_histogram: Histogram = Histogram(
    "couchers_servicer_serde_seconds",
    "Protobuf request deserialization / response serialization time per gRPC call",
    labelnames=["method", "direction"],
    buckets=MACHINE_DURATION_SECONDS,
)


def observe_in_servicer_serde_histogram(method: str, direction: str, serde_s: float) -> None:
    servicer_serde_histogram.labels(method, direction).observe(serde_s)


# liveall keeps one series per worker pid (and drops dead workers), so these also show load balance across workers.
# Updated from inside each worker since the /metrics scrape runs in the parent, which has neither pool.
grpc_in_flight_gauge: Gauge = Gauge(
    "couchers_grpc_in_flight",
    "Outstanding gRPC calls (running plus queued for a server thread), per worker process",
    multiprocess_mode="liveall",
)
grpc_threadpool_queue_depth_gauge: Gauge = Gauge(
    "couchers_grpc_threadpool_queue_depth",
    "gRPC calls queued waiting for a free server thread, per worker process",
    multiprocess_mode="liveall",
)
db_pool_checked_out_gauge: Gauge = Gauge(
    "couchers_db_pool_checked_out",
    "Checked-out DB connections, per worker process",
    multiprocess_mode="liveall",
)


gc_pause_histogram: Histogram = Histogram(
    "couchers_gc_pause_seconds",
    "Duration of each garbage collection, which pauses every thread in the process, by generation, per worker process",
    labelnames=["generation"],
    buckets=MACHINE_DURATION_SECONDS,
)

_gc_pauses: deque[tuple[int, float]] = deque(maxlen=10_000)
_gc_started_at = 0.0


# Observing straight from here could deadlock: a collection can start inside an allocation in a thread that already
# holds prometheus_client's multiprocess lock, so durations are queued and observed by the sampler thread instead
def _record_gc(phase: str, info: dict[str, int]) -> None:
    global _gc_started_at
    if phase == "start":
        _gc_started_at = time.perf_counter()
    else:
        _gc_pauses.append((info["generation"], time.perf_counter() - _gc_started_at))


def _observe_gc_pauses() -> None:
    while _gc_pauses:
        generation, duration_s = _gc_pauses.popleft()
        gc_pause_histogram.labels(str(generation)).observe(duration_s)


def start_worker_resource_sampler(executor: ThreadPoolExecutor, engine: Engine, interval: float = 1.0) -> None:
    def sample() -> None:
        while True:
            # _work_queue is private but stable: tasks gRPC has submitted that no thread has picked up yet
            grpc_threadpool_queue_depth_gauge.set(executor._work_queue.qsize())
            db_pool_checked_out_gauge.set(cast(QueuePool, engine.pool).checkedout())
            _observe_gc_pauses()
            time.sleep(interval)

    gc.callbacks.append(_record_gc)
    threading.Thread(target=sample, daemon=True, name="resource-sampler").start()


supervised_children_alive_gauge: Gauge = Gauge(
    "couchers_supervised_children_alive",
    "Child processes (API workers, background workers, scheduler) the supervisor currently sees alive",
    multiprocess_mode="mostrecent",
)


# Simple count of API calls, broken down by method and the client platform header. Cheap (a counter, no buckets) and
# answers "how much traffic comes from each platform".
api_calls_counter: Counter = Counter(
    "couchers_api_calls_total",
    "Number of gRPC API calls",
    labelnames=["method", "platform"],
)


def observe_api_call(method: str, client_platform: ClientPlatform | None) -> None:
    api_calls_counter.labels(method, client_platform.name if client_platform is not None else "unknown").inc()


# list of gauge names and function to execute to set value to
# the python prometheus client does not support Gauge.set_function, so instead we hack around it and set each gauge just
# before collection with this
_set_hacky_gauges_funcs: list[tuple[Gauge, Callable[[], Any]]] = []


def _make_gauge_from_query(name: str, description: str, statement: Select[*tuple[Any, ...]]) -> Gauge:
    """
    Given a name, description and statement that is a sqlalchemy statement, creates a gauge from it

    statement should be a sqlalchemy SELECT statement that returns a single number
    """

    def f() -> Any:
        with tracer.start_as_current_span(f"metric.{name}"):
            with session_scope() as session:
                return session.execute(statement).scalar_one()

    gauge = Gauge(name, description, multiprocess_mode="mostrecent")
    _set_hacky_gauges_funcs.append((gauge, f))
    return gauge


# list of labeled gauges and the function to populate their label values just before collection
_set_hacky_labeled_gauges_funcs: list[tuple[Gauge, Callable[[Gauge], None]]] = []


def _make_labeled_gauge_from_query(
    name: str,
    description: str,
    labelname: str,
    statement: Select[*tuple[Any, ...]],
) -> Gauge:
    """
    Given a name, description, label name and statement, creates a gauge with one label set from the statement.

    statement should be a sqlalchemy SELECT statement that returns rows of (label_value, count).
    """

    gauge = Gauge(name, description, labelnames=[labelname], multiprocess_mode="mostrecent")

    def f(g: Gauge) -> None:
        with tracer.start_as_current_span(f"metric.{name}"):
            with session_scope() as session:
                rows = session.execute(statement).all()
        for label_value, count in rows:
            g.labels(str(label_value)).set(count)

    _set_hacky_labeled_gauges_funcs.append((gauge, f))
    return gauge


# list of functions that each run one query and populate several gauges from the single result row
_set_hacky_multi_gauges_funcs: list[Callable[[], None]] = []


def _make_gauges_from_single_pass(
    span_name: str,
    make_statement: Callable[[list[Any]], Select[*tuple[Any, ...]]],
    specs: Sequence[tuple[str, str, ColumnElement[bool] | None]],
    labeled_specs: Sequence[tuple[Gauge, str, ColumnElement[bool]]] = (),
) -> list[Gauge]:
    """
    Creates a gauge per spec, plus label values on already-created labeled gauges, all from one pass over the table.

    Each spec is (name, description, condition) and counts the rows matching that condition, or every row if it is
    None; each labeled spec is (gauge, label value, condition). make_statement is handed the count columns and
    returns the statement to run them in, so the caller owns the FROM and any joins.

    Counting with count(*) FILTER in a single statement rather than one statement per gauge is the whole point: as
    separate queries these were a full sequential scan of the table each, on every scrape.
    """
    conditions = [condition for _, _, condition in specs] + [condition for _, _, condition in labeled_specs]
    keys = [f"c{i}" for i in range(len(conditions))]
    statement = make_statement(
        [
            (func.count() if condition is None else func.count().filter(condition)).label(key)
            for key, condition in zip(keys, conditions)
        ]
    )
    gauges = [Gauge(name, description, multiprocess_mode="mostrecent") for name, description, _ in specs]

    def f() -> None:
        with tracer.start_as_current_span(f"metric.{span_name}"):
            with session_scope() as session:
                row = session.execute(statement).one()._mapping
        for gauge, key in zip(gauges, keys):
            gauge.set(row[key])
        for (labeled_gauge, label_value, _), labeled_key in zip(labeled_specs, keys[len(specs) :]):
            labeled_gauge.labels(label_value).set(row[labeled_key])

    _set_hacky_multi_gauges_funcs.append(f)
    return gauges


_active_user_periods: list[tuple[str, str, timedelta]] = [
    ("5m", "5 min", timedelta(minutes=5)),
    ("24h", "24 hours", timedelta(hours=24)),
    ("1month", "1 month", timedelta(weeks=4)),
    ("3month", "3 months", timedelta(weeks=13)),
    ("6month", "6 months", timedelta(weeks=26)),
    ("12month", "12 months", timedelta(days=365)),
]

# Number of users bucketed by how recently they were last active. Ordered upper bounds, made mutually exclusive by
# _active_users_bucket_specs so every bucket can be counted in the same pass.
_active_users_buckets: list[tuple[str, timedelta | None]] = [
    ("<1d", timedelta(days=1)),
    ("1d-1w", timedelta(days=7)),
    ("1w-1m", timedelta(weeks=4)),
    ("1m-6m", timedelta(weeks=26)),
    ("6m-12m", timedelta(days=365)),
    ("12m-24m", timedelta(days=730)),
    ("24m+", None),
]
_active_users_age = func.now() - User.last_active

active_users_by_recency_gauge: Gauge = Gauge(
    "couchers_active_users_by_recency",
    "Number of users bucketed by how recently they were last active",
    labelnames=["period"],
    multiprocess_mode="mostrecent",
)


def _active_users_bucket_specs() -> list[tuple[Gauge, str, ColumnElement[bool]]]:
    specs = []
    lower: timedelta | None = None
    for label, upper in _active_users_buckets:
        bounds = []
        if lower is not None:
            bounds.append(_active_users_age >= lower)
        if upper is not None:
            bounds.append(_active_users_age < upper)
        specs.append((active_users_by_recency_gauge, label, and_(*bounds)))
        lower = upper
    return specs


def _make_users_gauges() -> list[Gauge]:
    # Galleries holding at least one photo, outer joined below so the avatar check in the completed profile spec is a
    # hash join rather than a subplan run once per user inside the FILTER clause.
    galleries_with_photos = select(PhotoGalleryItem.gallery_id).distinct().subquery("galleries_with_photos")

    specs: list[tuple[str, str, ColumnElement[bool] | None]] = [
        ("couchers_users", "Total number of users", None),
        *[
            (
                f"couchers_active_users_{name}",
                f"Number of active users in the last {description}",
                _active_users_age < interval,
            )
            for name, description, interval in _active_user_periods
        ],
        ("couchers_users_man", "Total number of users with gender 'Man'", User.gender == "Man"),
        ("couchers_users_woman", "Total number of users with gender 'Woman'", User.gender == "Woman"),
        ("couchers_users_nonbinary", "Total number of users with gender 'Non-binary'", User.gender == "Non-binary"),
        (
            "couchers_users_can_host",
            "Total number of users with hosting status 'can_host'",
            User.hosting_status == HostingStatus.can_host,
        ),
        (
            "couchers_users_cant_host",
            "Total number of users with hosting status 'cant_host'",
            User.hosting_status == HostingStatus.cant_host,
        ),
        (
            "couchers_users_maybe",
            "Total number of users with hosting status 'maybe'",
            User.hosting_status == HostingStatus.maybe,
        ),
        (
            "couchers_users_completed_profile",
            "Total number of users with a completed profile",
            has_completed_profile_expression(galleries_with_photos),
        ),
        (
            "couchers_users_completed_my_home",
            "Total number of users with a completed my home section",
            cast(ColumnElement[bool], User.has_completed_my_home),
        ),
    ]

    return _make_gauges_from_single_pass(
        "couchers_users",
        lambda columns: (
            select(*columns)
            .select_from(User)
            .outerjoin(galleries_with_photos, galleries_with_photos.c.gallery_id == User.profile_gallery_id)
            .where(User.is_visible)
        ),
        specs,
        _active_users_bucket_specs(),
    )


# Each of these was its own SELECT count(*) FROM users, which added up to roughly sixteen full scans of the table on
# every scrape and dominated all sequential tuple reads in the database.
users_gauges: list[Gauge] = _make_users_gauges()

# Number of users per community, labeled by community name. Only includes communities at the region level or
# broader (world, macroregion, region).
users_per_community_gauge: Gauge = _make_labeled_gauge_from_query(
    "couchers_users_per_community",
    "Number of users per community, for regions and broader",
    "community",
    (
        select(Cluster.name, func.coalesce(ClusterSubscriptionCount.count, 0))
        .select_from(Node)
        .join(Cluster, and_(Cluster.parent_node_id == Node.id, Cluster.is_official_cluster))
        .outerjoin(ClusterSubscriptionCount, ClusterSubscriptionCount.cluster_id == Cluster.id)
        .where(Node.node_type <= NodeType.region)
    ),
)

# Window for the per-platform daily-active-user metrics. Kept to 24h so the user_activity scan stays cheap (an index
# scan of just the last day's rows), letting these gauges be computed inline on every scrape.
_ACTIVE_USERS_BY_PLATFORM_WINDOW = timedelta(hours=24)
# Platforms counted as "mobile" for the mobile-share fraction (native apps plus the mobile web viewport).
_MOBILE_PLATFORMS = [ClientPlatform.web_mobile, ClientPlatform.app_ios, ClientPlatform.app_android]


def active_users_by_platform_statement() -> Select[*tuple[Any, ...]]:
    # one scan of the last 24h of user_activity: distinct active users in total, the mobile subset (for the share
    # fraction), and a breakdown per platform. client_platform is set from a header the client explicitly sends; it's
    # null for some other client (e.g. an API key script) or activity from before the header existed, so the
    # per-platform counts don't sum to the total and "mobile" needs its own union count rather than summing labels.
    distinct_users = func.count(distinct(UserActivity.user_id))
    return (
        select(
            distinct_users.label("total"),
            distinct_users.filter(UserActivity.client_platform.in_(_MOBILE_PLATFORMS)).label("mobile"),
            *[
                distinct_users.filter(UserActivity.client_platform == platform).label(platform.name)
                for platform in ClientPlatform
            ],
        )
        .select_from(UserActivity)
        .join(User, User.id == UserActivity.user_id)
        .where(User.is_visible)
        .where(UserActivity.period > func.now() - _ACTIVE_USERS_BY_PLATFORM_WINDOW)
    )


# Distinct active users in the last 24h, split by client platform.
active_users_by_platform_gauge: Gauge = Gauge(
    "couchers_active_users_by_platform",
    "Distinct active users in the last 24h, split by client platform (web_desktop, web_mobile, app_ios, app_android)",
    labelnames=["platform"],
    multiprocess_mode="mostrecent",
)

# Fraction of the last 24h's distinct active users who had any mobile activity. The headline "mobile is key" number.
active_users_mobile_fraction_gauge: Gauge = Gauge(
    "couchers_active_users_mobile_fraction",
    "Fraction of distinct active users in the last 24h with any mobile activity (web_mobile, app_ios, app_android)",
    multiprocess_mode="mostrecent",
)


def _set_active_users_by_platform(gauge: Gauge) -> None:
    with tracer.start_as_current_span("metric.couchers_active_users_by_platform"):
        with session_scope() as session:
            row = session.execute(active_users_by_platform_statement()).one()._mapping
    for platform in ClientPlatform:
        gauge.labels(platform.name).set(row[platform.name])
    total = row["total"]
    active_users_mobile_fraction_gauge.set(row["mobile"] / total if total else 0.0)


_set_hacky_labeled_gauges_funcs.append((active_users_by_platform_gauge, _set_active_users_by_platform))

community_issues_gauge: Gauge = Gauge(
    "couchers_community_issues",
    "Open issues found by the community checks, by rule and priority",
    labelnames=["rule", "priority"],
    multiprocess_mode="mostrecent",
)


def _set_community_issues(gauge: Gauge) -> None:
    with tracer.start_as_current_span("metric.couchers_community_issues"):
        with session_scope() as session:
            rows = session.execute(
                select(CommunityIssue.rule, CommunityIssue.priority, func.count())
                .where(CommunityIssue.resolved.is_(None))
                .group_by(CommunityIssue.rule, CommunityIssue.priority)
            ).all()
    counts = {(rule, priority): count for rule, priority, count in rows}
    for rule in COMMUNITY_ISSUE_RULES:
        for priority in CommunityIssuePriority:
            gauge.labels(rule, priority.name).set(counts.get((rule, priority), 0))


_set_hacky_labeled_gauges_funcs.append((community_issues_gauge, _set_community_issues))


def _from_last_community_check_run(column: Any) -> Select[*tuple[Any, ...]]:
    return select(func.coalesce(select(column).order_by(CommunityCheckRun.id.desc()).limit(1).scalar_subquery(), 0))


community_checks_active_users_gauge: Gauge = _make_gauge_from_query(
    "couchers_community_checks_active_users",
    "Users active in the last 90 days, as of the last run of the community checks",
    _from_last_community_check_run(CommunityCheckRun.active_users),
)

active_users_outside_localities_gauge: Gauge = _make_gauge_from_query(
    "couchers_active_users_outside_localities",
    "Users active in the last 90 days whose location is outside every locality, as of the last run of the community "
    "checks",
    _from_last_community_check_run(CommunityCheckRun.active_users_outside_localities),
)

session_activity_compaction_lag_gauge: Gauge = _make_gauge_from_query(
    "couchers_session_activity_compaction_lag_seconds",
    "Age of the oldest API call not yet compacted into sessions and user_activity, 0 if none are waiting",
    select(func.coalesce(func.extract("epoch", func.now() - func.min(SessionTouch.time)), 0)),
)

sent_message_gauge: Gauge = _make_gauge_from_query(
    "couchers_users_sent_message",
    "Total number of users who have sent a message",
    (select(func.count(distinct(Message.author_id))).join(User, User.id == Message.author_id).where(User.is_visible)),
)

sent_request_gauge: Gauge = _make_gauge_from_query(
    "couchers_users_sent_request",
    "Total number of users who have sent a host request",
    (
        select(func.count(distinct(HostRequest.initiator_user_id)))
        .join(User, User.id == HostRequest.initiator_user_id)
        .where(User.is_visible)
        # don't include public trip offers
        .where(HostRequest.proposal_kind == StayProposalKind.request)
    ),
)

has_reference_gauge: Gauge = _make_gauge_from_query(
    "couchers_users_has_reference",
    "Total number of users who have a reference",
    (
        select(func.count(distinct(Reference.to_user_id)))
        .join(User, User.id == Reference.to_user_id)
        .where(User.is_visible)
    ),
)

rsvpd_to_event_gauge: Gauge = _make_gauge_from_query(
    "couchers_users_rsvpd_to_event",
    "Total number of users who have RSVPd to an event",
    (
        select(func.count(distinct(EventOccurrenceAttendee.user_id)))
        .join(User, User.id == EventOccurrenceAttendee.user_id)
        .where(User.is_visible)
    ),
)

background_jobs_ready_to_execute_gauge: Gauge = _make_gauge_from_query(
    "couchers_background_jobs_ready_to_execute",
    "Total number of background jobs ready to execute",
    select(func.count()).select_from(BackgroundJob).where(BackgroundJob.ready_for_retry),
)

background_jobs_no_jobs_counter: Counter = Counter(
    "couchers_background_jobs_no_jobs_total",
    "Number of times a bg worker tries to grab a job but there is none",
)

background_jobs_got_job_counter: Counter = Counter(
    "couchers_background_jobs_got_job_total",
    "Number of times a bg worker grabbed a job",
)


signup_initiations_counter: Counter = Counter(
    "couchers_signup_initiations_total",
    "Number of initiated signups",
)
signup_completions_counter: Counter = Counter(
    "couchers_signup_completions_total",
    "Number of completed signups",
    labelnames=["gender"],
)
# Per-step signup funnel counters. Each fires once, the first time a signup flow satisfies the given gate, so
# that step_total/initiations_total gives the fraction of signups that reached that step. Unlabeled to match
# signup_initiations_counter for clean ratios.
signup_account_filled_counter: Counter = Counter(
    "couchers_signup_account_filled_total",
    "Number of signup flows that filled in their account details",
)
signup_email_verified_counter: Counter = Counter(
    "couchers_signup_email_verified_total",
    "Number of signup flows that verified their email address",
)
signup_guidelines_accepted_counter: Counter = Counter(
    "couchers_signup_guidelines_accepted_total",
    "Number of signup flows that accepted the community guidelines",
)
signup_motivations_filled_counter: Counter = Counter(
    "couchers_signup_motivations_filled_total",
    "Number of signup flows that filled in their motivations",
)
signup_time_histogram: Histogram = Histogram(
    "couchers_signup_time_seconds",
    "Time taken for a user to sign up",
    labelnames=["gender"],
    buckets=(30, 60, 90, 120, 180, 240, 300, 360, 420, 480, 540, 600, 900, 1200, 1800, 3600, 7200, _INF),
)

signup_email_changes_counter: Counter = Counter(
    "couchers_signup_email_changes_total",
    "Number of times email is changed during signup",
)

logins_counter: Counter = Counter(
    "couchers_logins_total",
    "Number of logins",
    labelnames=["gender"],
)

password_reset_initiations_counter: Counter = Counter(
    "couchers_password_reset_initiations_total",
    "Number of password reset initiations",
)
password_reset_completions_counter: Counter = Counter(
    "couchers_password_reset_completions_total",
    "Number of password reset completions",
)

account_deletion_initiations_counter: Counter = Counter(
    "couchers_account_deletion_initiations_total",
    "Number of account deletion initiations",
    labelnames=["gender"],
)
account_deletion_completions_counter: Counter = Counter(
    "couchers_account_deletion_completions_total",
    "Number of account deletion completions",
    labelnames=["gender"],
)
account_recoveries_counter: Counter = Counter(
    "couchers_account_recoveries_total",
    "Number of account recoveries",
    labelnames=["gender"],
)

strong_verification_initiations_counter: Counter = Counter(
    "couchers_strong_verification_initiations_total",
    "Number of strong verification initiations",
    labelnames=["gender"],
)
strong_verification_completions_counter: Counter = Counter(
    "couchers_strong_verification_completions_total",
    "Number of strong verification completions",
)
strong_verification_data_deletions_counter: Counter = Counter(
    "couchers_strong_verification_data_deletions_total",
    "Number of strong verification data deletions",
    labelnames=["gender"],
)

host_requests_sent_counter: Counter = Counter(
    "couchers_host_requests_total",
    "Number of host requests sent",
    labelnames=["from_gender", "to_gender"],
)
public_trip_offers_sent_counter: Counter = Counter(
    "couchers_public_trip_offers_total",
    "Number of offers to host sent on public trips, from the host to the traveller",
    labelnames=["from_gender", "to_gender"],
)
host_request_responses_counter: Counter = Counter(
    "couchers_host_requests_responses_total",
    "Number of responses to host requests",
    labelnames=["responder_gender", "other_gender", "response_type"],
)

sent_messages_counter: Counter = Counter(
    "couchers_sent_messages_total",
    "Number of messages sent",
    labelnames=["gender", "message_type"],
)


push_notification_counter: Counter = Counter(
    "couchers_push_notification_total",
    "Number of push notification delivery attempts",
    labelnames=["platform", "outcome"],
)
emails_counter: Counter = Counter(
    "couchers_emails_total",
    "Number of emails sent",
)


# Revenue from successful Stripe charges, in cents, split by source (donation vs merch).
revenue_cents_counter: Counter = Counter(
    "couchers_revenue_cents_total",
    "Revenue from successful Stripe charges, in cents",
    labelnames=["type"],
)


def observe_revenue(revenue_type: str, amount_cents: int) -> None:
    revenue_cents_counter.labels(revenue_type).inc(amount_cents)


antibots_assessed_counter: Counter = Counter(
    "couchers_antibots_assessed_total",
    "Number of times an antibot assessment is created",
    labelnames=["action"],
)

antibot_score_histogram: Histogram = Histogram(
    "couchers_antibot_score",
    "Score of antibot assessments",
    labelnames=["action"],
    buckets=tuple(x / 20 for x in range(0, 21)),
)

host_request_first_response_histogram: Histogram = Histogram(
    "couchers_host_request_first_response_seconds",
    "Response time to host requests",
    labelnames=["host_gender", "surfer_gender", "response_type"],
    buckets=(
        1 * 60,  # 1m
        2 * 60,  # 2m
        5 * 60,  # 5m
        10 * 60,  # 10m
        15 * 60,  # 15m
        30 * 60,  # 30m
        45 * 60,  # 45m
        3_600,  # 1h
        2 * 3_600,  # 2h
        3 * 3_600,  # 3h
        6 * 3_600,  # 6h
        12 * 3_600,  # 12h
        86_400,  # 24h
        2 * 86_400,  # 2d
        5 * 86_400,  # 4d
        602_000,  # 1w
        2 * 602_000,  # 2w
        3 * 602_000,  # 3w
        4 * 602_000,  # 4w
        _INF,
    ),
)
account_age_on_host_request_create_histogram: Histogram = Histogram(
    "couchers_account_age_on_host_request_create_histogram_seconds",
    "Age of account sending a host request",
    labelnames=["surfer_gender", "host_gender"],
    buckets=(
        5 * 60,  # 5m
        10 * 60,  # 10m
        15 * 60,  # 15m
        30 * 60,  # 30m
        45 * 60,  # 45m
        3_600,  # 1h
        2 * 3_600,  # 2h
        3 * 3_600,  # 3h
        6 * 3_600,  # 6h
        12 * 3_600,  # 12h
        86_400,  # 24h
        2 * 86_400,  # 2d
        3 * 86_400,  # 3d
        4 * 86_400,  # 4d
        5 * 86_400,  # 5d
        6 * 86_400,  # 6d
        602_000,  # 1w
        2 * 602_000,  # 2w
        3 * 602_000,  # 3w
        4 * 602_000,  # 4w
        5 * 602_000,  # 5w
        10 * 602_000,  # 10w
        25 * 602_000,  # 25w
        52 * 602_000,  # 52w
        104 * 602_000,  # 104w
        _INF,
    ),
)


# =============================================================================
# Moderation metrics
# =============================================================================

# Gauges: Queue lengths
moderation_queue_length_gauge: Gauge = _make_gauge_from_query(
    "couchers_moderation_queue_length",
    "Total number of unresolved items in the moderation queue",
    select(func.count()).select_from(ModerationQueueItem).where(ModerationQueueItem.resolved_by_log_id.is_(None)),
)

moderation_queue_length_by_trigger_gauges: list[Gauge] = [
    _make_gauge_from_query(
        f"couchers_moderation_queue_length_{trigger.name.lower()}",
        f"Number of unresolved items in the moderation queue with trigger {trigger.name}",
        select(func.count())
        .select_from(ModerationQueueItem)
        .where(ModerationQueueItem.resolved_by_log_id.is_(None))
        .where(ModerationQueueItem.trigger == trigger),
    )
    for trigger in ModerationTrigger
]

moderation_queue_length_by_object_type_gauges: list[Gauge] = [
    _make_gauge_from_query(
        f"couchers_moderation_queue_length_{object_type.name.lower()}",
        f"Number of unresolved items in the moderation queue for {object_type.name}",
        select(func.count())
        .select_from(ModerationQueueItem)
        .join(ModerationState, ModerationQueueItem.moderation_state_id == ModerationState.id)
        .where(ModerationQueueItem.resolved_by_log_id.is_(None))
        .where(ModerationState.object_type == object_type),
    )
    for object_type in ModerationObjectType
]

# Gauges: Items in each visibility state by object type
moderation_visibility_gauges: list[Gauge] = [
    _make_gauge_from_query(
        f"couchers_moderation_items_{object_type.name.lower()}_{visibility.name.lower()}",
        f"Number of {object_type.name} items with visibility {visibility.name}",
        select(func.count())
        .select_from(ModerationState)
        .where(ModerationState.object_type == object_type)
        .where(ModerationState.visibility == visibility),
    )
    for object_type in ModerationObjectType
    for visibility in ModerationVisibility
]

# Counters: Moderation actions taken
moderation_actions_counter: Counter = Counter(
    "couchers_moderation_actions_total",
    "Number of moderation actions taken",
    labelnames=["action", "object_type"],
)


def observe_moderation_action(action: ModerationAction, object_type: ModerationObjectType) -> None:
    moderation_actions_counter.labels(action.name, object_type.name).inc()


# Counters: Visibility state transitions
moderation_visibility_transitions_counter: Counter = Counter(
    "couchers_moderation_visibility_transitions_total",
    "Number of visibility state transitions",
    labelnames=["from_visibility", "to_visibility", "object_type"],
)


def observe_moderation_visibility_transition(
    from_visibility: ModerationVisibility, to_visibility: ModerationVisibility, object_type: ModerationObjectType
) -> None:
    moderation_visibility_transitions_counter.labels(from_visibility.name, to_visibility.name, object_type.name).inc()


# Counters: Auto-approved items
moderation_auto_approved_counter: Counter = Counter(
    "couchers_moderation_auto_approved_total",
    "Number of items that were auto-approved",
)


# Counters: Queue items created
moderation_queue_items_created_counter: Counter = Counter(
    "couchers_moderation_queue_items_created_total",
    "Number of moderation queue items created",
    labelnames=["trigger", "object_type"],
)


def observe_moderation_queue_item_created(trigger: ModerationTrigger, object_type: ModerationObjectType) -> None:
    moderation_queue_items_created_counter.labels(trigger.name, object_type.name).inc()


# Counters: Queue items resolved
moderation_queue_items_resolved_counter: Counter = Counter(
    "couchers_moderation_queue_items_resolved_total",
    "Number of moderation queue items resolved",
    labelnames=["trigger", "action", "object_type"],
)


def observe_moderation_queue_item_resolved(
    trigger: ModerationTrigger, action: ModerationAction, object_type: ModerationObjectType
) -> None:
    moderation_queue_items_resolved_counter.labels(trigger.name, action.name, object_type.name).inc()


# Histogram: Time to resolve queue items
moderation_queue_resolution_time_histogram: Histogram = Histogram(
    "couchers_moderation_queue_resolution_seconds",
    "Time taken to resolve moderation queue items",
    labelnames=["trigger", "action", "object_type"],
    buckets=(
        0.1,
        0.25,
        0.5,
        1,
        2.5,
        5,
        10,
        30,
        60,
        5 * 60,
        15 * 60,
        30 * 60,
        3_600,
        2 * 3_600,
        6 * 3_600,
        12 * 3_600,
        86_400,
        2 * 86_400,
        3 * 86_400,
        7 * 86_400,
        14 * 86_400,
        30 * 86_400,
        _INF,
    ),
)


def observe_moderation_queue_resolution_time(
    trigger: ModerationTrigger, action: ModerationAction, object_type: ModerationObjectType, duration_s: float
) -> None:
    moderation_queue_resolution_time_histogram.labels(trigger.name, action.name, object_type.name).observe(duration_s)


nonvisible_user_access_counter: Counter = Counter(
    "couchers_nonvisible_user_access_total",
    "Number of access events involving nonvisible (banned/shadowed/deleted) users",
    labelnames=["access_type", "target_state"],
)


def observe_nonvisible_user_access(access_type: NonvisibleUserAccessType, target_state: NonvisibleUserState) -> None:
    nonvisible_user_access_counter.labels(access_type.name, target_state.name).inc()


postcards_sent_counter: Counter = Counter(
    "couchers_postcards_sent_total",
    "Number of postcards sent via MyPostcard",
    labelnames=["country_code"],
)


# Native app / OTA update metrics. Bucket layout is minute-resolution at the low end (watch an OTA
# rolling out), dense around the OTA (~28d) and store (~91d) windows, and sparse past it for stragglers.
_NATIVE_AGE_BUCKETS: tuple[float, ...] = (
    60,
    5 * 60,
    15 * 60,
    30 * 60,
    3_600,
    2 * 3_600,
    6 * 3_600,
    12 * 3_600,
    86_400,
    2 * 86_400,
    3 * 86_400,
    5 * 86_400,
    7 * 86_400,
    10 * 86_400,
    14 * 86_400,
    21 * 86_400,
    28 * 86_400,
    35 * 86_400,
    45 * 86_400,
    60 * 86_400,
    75 * 86_400,
    91 * 86_400,
    120 * 86_400,
    150 * 86_400,
    180 * 86_400,
    270 * 86_400,
    365 * 86_400,
    730 * 86_400,
    _INF,
)

native_bundle_age_histogram: Histogram = Histogram(
    "couchers_native_bundle_age_seconds",
    "Age of the OTA bundle reported by the client at CheckNativeStatus, by platform and launch source",
    labelnames=["platform", "is_ota_launch"],
    buckets=_NATIVE_AGE_BUCKETS,
)


def observe_native_bundle_age(platform: str, is_ota_launch: bool, age_s: float) -> None:
    native_bundle_age_histogram.labels(platform or "unknown", "true" if is_ota_launch else "false").observe(age_s)


native_binary_age_histogram: Histogram = Histogram(
    "couchers_native_binary_age_seconds",
    "Age of the embedded native binary reported by the client at CheckNativeStatus, by platform",
    labelnames=["platform"],
    buckets=_NATIVE_AGE_BUCKETS,
)


def observe_native_binary_age(platform: str, age_s: float) -> None:
    native_binary_age_histogram.labels(platform or "unknown").observe(age_s)


native_update_decisions_counter: Counter = Counter(
    "couchers_native_update_decisions_total",
    "CheckNativeStatus decisions, by platform / action / severity",
    labelnames=["platform", "action", "severity"],
)


def observe_native_update_decision(platform: str, action: str, severity: str) -> None:
    native_update_decisions_counter.labels(platform or "unknown", action, severity).inc()


native_banned_bundle_hits_counter: Counter = Counter(
    "couchers_native_banned_bundle_hits_total",
    "CheckNativeStatus calls from a device running a banned OTA bundle, by platform",
    labelnames=["platform"],
)


def observe_native_banned_bundle_hit(platform: str) -> None:
    native_banned_bundle_hits_counter.labels(platform or "unknown").inc()


native_ota_manifest_requests_counter: Counter = Counter(
    "couchers_native_ota_manifest_requests_total",
    "GetNativeUpdateManifest requests, by platform and result (served, no_update, no_match)",
    labelnames=["platform", "result"],
)


def observe_native_ota_manifest_request(platform: str, result: str) -> None:
    native_ota_manifest_requests_counter.labels(platform or "unknown", result).inc()


# One increment per CheckNativeStatus, labeled by build/bundle identity, to see the live mix of
# versions and bundles running in the fleet.
native_client_checkins_counter: Counter = Counter(
    "couchers_native_client_checkins_total",
    "CheckNativeStatus calls, labeled by build/bundle identity",
    labelnames=[
        "platform",
        "is_ota_launch",
        "embedded_display_version",
        "embedded_runtime_version",
        "ota_display_version",
        "ota_update_id",
    ],
)


def observe_native_client_checkin(
    platform: str,
    is_ota_launch: bool,
    embedded_display_version: str,
    embedded_runtime_version: str,
    ota_display_version: str,
    ota_update_id: str,
) -> None:
    native_client_checkins_counter.labels(
        platform or "unknown",
        "true" if is_ota_launch else "false",
        embedded_display_version or "unknown",
        embedded_runtime_version or "unknown",
        ota_display_version or "none",
        ota_update_id or "none",
    ).inc()


# Recomputed at scrape time via the hacky-gauge mechanism, so it reflects live age. 0 when disabled
# or never pulled.
def _feature_flags_staleness_seconds() -> float:
    return experimentation.seconds_since_last_fetch() or 0.0


feature_flags_staleness_gauge: Gauge = Gauge(
    "couchers_feature_flags_staleness_seconds",
    "Seconds since feature flags were last successfully fetched from GrowthBook",
    multiprocess_mode="mostrecent",
)
_set_hacky_gauges_funcs.append((feature_flags_staleness_gauge, _feature_flags_staleness_seconds))


feature_flag_evaluations_counter: Counter = Counter(
    "couchers_feature_flag_evaluations_total",
    "Number of feature flag evaluations, by flag key, evaluation source, and resolved value",
    labelnames=["flag_key", "source", "value"],
)

_MAX_FLAG_VALUE_LABEL_LEN = 32


def _stringify_flag_value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float, str)):
        s = str(value)
        return s if len(s) <= _MAX_FLAG_VALUE_LABEL_LEN else f"<{type(value).__name__}>"
    if value is None:
        return "None"
    return f"<{type(value).__name__}>"


def observe_feature_flag_evaluation(flag_key: str, source: str, value: Any) -> None:
    feature_flag_evaluations_counter.labels(flag_key, source, _stringify_flag_value(value)).inc()


# =============================================================================
# bfc metrics (see couchers/bfc.py)
# =============================================================================

bfc_rpc_duration_histogram: Histogram = Histogram(
    "couchers_bfc_rpc_duration_seconds",
    "Duration of calls to bfc as the backend sees them, by method and gRPC status code",
    labelnames=["method", "code"],
    buckets=MACHINE_DURATION_SECONDS,
)


def observe_bfc_rpc(method: str, code: str, duration_s: float) -> None:
    bfc_rpc_duration_histogram.labels(method, code).observe(duration_s)


# source is "bfc" when bfc served the response, "fallback" when bfc was asked and failed, and "backend" otherwise
bfc_function_duration_histogram: Histogram = Histogram(
    "couchers_bfc_function_duration_seconds",
    "End-to-end duration of backend handlers that can use bfc, by function and where the response came from",
    labelnames=["function", "source"],
    buckets=MACHINE_DURATION_SECONDS,
)


def observe_bfc_function(function: str, source: str, duration_s: float) -> None:
    bfc_function_duration_histogram.labels(function, source).observe(duration_s)


bfc_fallbacks_counter: Counter = Counter(
    "couchers_bfc_fallbacks_total",
    "Times the backend served its own answer because bfc failed, by function and gRPC status code",
    labelnames=["function", "code"],
)


def observe_bfc_fallback(function: str, code: str) -> None:
    bfc_fallbacks_counter.labels(function, code).inc()


# =============================================================================
# Rate limiting metrics (see couchers/middleware/ratelimit.py)
# =============================================================================

# "shadowed" = a limit tripped but enforcement is off; "failed_open" = the store was unreachable so nothing
# could be counted. Both let the request through.
rate_limit_checks_counter: Counter = Counter(
    "couchers_rate_limit_checks_total",
    "Rate limit checks, by method and decision (allowed, shadowed, blocked, failed_open)",
    labelnames=["method", "decision"],
)


def observe_rate_limit_check(method: str, decision: str) -> None:
    rate_limit_checks_counter.labels(method, decision).inc()


# one increment per counter that tripped, so a single request can trip several
rate_limit_trips_counter: Counter = Counter(
    "couchers_rate_limit_trips_total",
    "Rate limit counters that tripped, by method, scope, dimension, and whether enforced",
    labelnames=["method", "scope", "dimension", "enforced"],
)


def observe_rate_limit_trip(method: str, scope: str, dimension: str, enforced: bool) -> None:
    rate_limit_trips_counter.labels(method, scope, dimension, "true" if enforced else "false").inc()


# unlabelled by method: the work is the same whichever method is being counted, and a label would multiply
# the series by the whole API surface
rate_limit_duration_histogram: Histogram = Histogram(
    "couchers_rate_limit_duration_seconds",
    "Time spent in the rate limit check",
    buckets=MACHINE_DURATION_SECONDS,
)


def observe_rate_limit_duration(duration_s: float) -> None:
    rate_limit_duration_histogram.observe(duration_s)


rate_limit_store_errors_counter: Counter = Counter(
    "couchers_rate_limit_store_errors_total",
    "Rate limit counter-store errors, which fail open, by exception type",
    labelnames=["exception"],
)


def observe_rate_limit_store_error(exception_type: str) -> None:
    rate_limit_store_errors_counter.labels(exception_type).inc()


def create_prometheus_server(port: int) -> Any:
    """custom start method to fix problem descrbied in https://github.com/prometheus/client_python/issues/155"""

    def app(environ: Any, start_response: Any) -> Any:
        # set hacky gauges
        for gauge, f in _set_hacky_gauges_funcs:
            gauge.set(f())
        for gauge, labeled_f in _set_hacky_labeled_gauges_funcs:
            labeled_f(gauge)
        for multi_f in _set_hacky_multi_gauges_funcs:
            multi_f()

        data = generate_latest(registry)
        start_response("200 OK", [("Content-type", CONTENT_TYPE_LATEST), ("Content-Length", str(len(data)))])
        return [data]

    httpd = exposition.make_server(  # type: ignore[attr-defined]
        "", port, app, exposition.ThreadingWSGIServer, handler_class=exposition._SilentHandler
    )
    t = threading.Thread(target=httpd.serve_forever)
    t.daemon = True
    t.start()
    return httpd
