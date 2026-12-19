"""
Feature flag and experimentation framework.

FEATURE_FLAGS_FILE_OVERRIDE_PATH (dev only) reads flags from a JSON file instead of GrowthBook;
unknown flags fall through to their in-code default either way.

Two ways to evaluate a flag:
  - Per-user/request: use the CouchersContext methods (context.get_boolean_value, get_string_value,
    etc.), which evaluate for the context's user and own the per-request evaluator cache.
  - Global (no user/request): use the module-level get_global_boolean_value / get_global_string_value
    / ... below. Use these ONLY when there is genuinely no user to evaluate for and no way to thread
    one through - per-user evaluation is impossible here, not merely that you don't expect the value
    to vary per user. Whenever a user is (or could reasonably be) available, use the context: only the
    per-user path can do percentage rollouts, experiments, and feature-usage tracking.

setup_experimentation() is called once at process startup.
"""

import itertools
import json
import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any

import urllib3
from growthbook import GrowthBook
from growthbook.common_types import Experiment, FeatureResult, Result
from sqlalchemy import BigInteger, ColumnElement, SQLColumnExpression, String, cast, exists, literal, select, true
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import aliased

from couchers import metrics
from couchers.config import config
from couchers.db import session_scope
from couchers.models import User, UserBadge, Volunteer
from couchers.models.logging import ExperimentExposure, ExposureSource, FeatureUsage

logger = logging.getLogger(__name__)

_REFRESH_INTERVAL_SECONDS = 60
_HTTP_CONNECT_TIMEOUT_SECONDS = 1
_HTTP_READ_TIMEOUT_SECONDS = 2


@dataclass(frozen=True)
class _Snapshot:
    """One feature payload from GrowthBook. A refresh replaces the whole snapshot and never edits one in place."""

    version: int
    features: dict[str, Any]
    saved_groups: dict[str, Any]


_initialized = False
# shared by every snapshot rather than counting on from the current one, so that no version is ever reused
_snapshot_versions = itertools.count(1)
_snapshot = _Snapshot(version=0, features={}, saved_groups={})
# readers just load _snapshot; this only serialises writers
_snapshot_write_lock = threading.Lock()
_refresh_stop = threading.Event()
_refresh_thread: threading.Thread | None = None
# Unix time of the last successful pull from GrowthBook (None until the first success). Set when we
# load from the API or seed from the disk cache; drives the staleness metric.
_last_fetch_time: float | None = None


class ExperimentationNotInitializedError(Exception):
    """Raised when experimentation functions are called before initialization."""


class GrowthBookUnavailableError(Exception):
    """Raised at startup when features can't be fetched and there's no usable disk cache to fall back on."""


def _fetch_features() -> dict[str, Any] | None:
    """Fetch the GrowthBook feature payload over HTTP. Returns None on failure."""
    api_host = config.GROWTHBOOK_API_HOST.rstrip("/")
    client_key = config.GROWTHBOOK_CLIENT_KEY
    url = f"{api_host}/api/features/{client_key}"
    try:
        http = urllib3.PoolManager(
            timeout=urllib3.Timeout(connect=_HTTP_CONNECT_TIMEOUT_SECONDS, read=_HTTP_READ_TIMEOUT_SECONDS)
        )
        r = http.request("GET", url, headers={"Accept-Encoding": "gzip, deflate"})
        if r.status >= 400:
            logger.warning("GrowthBook fetch returned status %d", r.status)
            return None
        return json.loads(r.data.decode("utf-8"))  # type: ignore[no-any-return]
    except Exception:
        logger.exception("GrowthBook fetch failed")
        return None


def _apply_response(response: dict[str, Any]) -> None:
    """Replace the current snapshot with a freshly fetched response."""
    global _snapshot
    with _snapshot_write_lock:
        _snapshot = _Snapshot(
            version=next(_snapshot_versions),
            features=response.get("features", {}),
            saved_groups=response.get("savedGroups", {}),
        )


def _set_last_fetch_time(when: float) -> None:
    global _last_fetch_time
    _last_fetch_time = when


def seconds_since_last_fetch() -> float | None:
    """Seconds since the last successful pull, or None if never pulled. Drives the staleness metric."""
    when = _last_fetch_time
    if when is None:
        return None
    return max(0.0, time.time() - when)


def _write_cache(response: dict[str, Any]) -> None:
    path = Path(config.GROWTHBOOK_CACHE_PATH)
    data = json.dumps({"fetched_at": time.time(), "response": response})
    # Temp file alongside the target then rename: rename is atomic within a filesystem, so a reader
    # never sees a half-written cache.
    with NamedTemporaryFile("w", dir=path.parent, prefix=".growthbook-cache-", suffix=".tmp", delete=False) as f:
        f.write(data)
        tmp = Path(f.name)
    tmp.replace(path)


def _read_cache() -> tuple[dict[str, Any], float] | None:
    """(response, fetched_at), or None if no cache file exists yet. A corrupt file raises."""
    path = Path(config.GROWTHBOOK_CACHE_PATH)
    if not path.exists():
        return None
    payload = json.loads(path.read_text())
    return payload["response"], payload["fetched_at"]


def _refresh_loop() -> None:
    while not _refresh_stop.wait(_REFRESH_INTERVAL_SECONDS):
        response = _fetch_features()
        if response is not None:
            _apply_response(response)
            _write_cache(response)
            _set_last_fetch_time(time.time())
            logger.debug("GrowthBook features refreshed")
        # On a failed fetch, keep last-known-good state and retry next tick; the staleness metric climbs.


@cache
def _load_local_flags(path_str: str) -> dict[str, Any]:
    """Read and validate the dev-only override file; cached per path."""
    # resolve relative to the backend root, independent of cwd (absolute paths are left untouched)
    path = Path(__file__).parent / ".." / ".." / path_str
    loaded = json.loads(path.read_text())
    if not isinstance(loaded, dict):
        raise ValueError(f"Feature flag override file {path} must contain a JSON object")
    logger.info("Loaded %d feature flag override(s) from %s", len(loaded), path)
    return loaded


def setup_experimentation() -> None:
    """
    Initialize the feature flag framework.

    Safe to call multiple times - subsequent calls are no-ops. In GrowthBook mode this fetches the
    feature payload once synchronously, then starts a background thread that refreshes every minute;
    request threads only ever read the in-memory snapshot. In local-file mode (dev only) it loads the
    JSON file once and never contacts GrowthBook.
    """
    global _initialized, _refresh_thread

    if _initialized:
        return

    if config.FEATURE_FLAGS_FILE_OVERRIDE_PATH:
        _load_local_flags(config.FEATURE_FLAGS_FILE_OVERRIDE_PATH)
        _initialized = True
        return

    logger.info("Initializing experimentation framework")

    response = _fetch_features()
    if response is not None:
        _apply_response(response)
        _write_cache(response)
        _set_last_fetch_time(time.time())
        logger.info("GrowthBook features loaded from API")
    else:
        # Unreachable at startup: fall back to the disk cache rather than booting on in-code defaults.
        cached = _read_cache()
        if cached is None:
            raise GrowthBookUnavailableError(
                "Could not fetch features from GrowthBook and no disk cache is available - refusing to "
                "start on in-code feature-flag defaults"
            )
        cached_response, fetched_at = cached
        _apply_response(cached_response)
        _set_last_fetch_time(fetched_at)
        logger.warning(
            "GrowthBook unavailable at startup; loaded features from disk cache (%.0fs old)",
            max(0.0, time.time() - fetched_at),
        )

    snapshot = _snapshot
    smoke_gb = GrowthBook(features=snapshot.features, saved_groups=snapshot.saved_groups)
    test_gate_result = smoke_gb.is_on("test_growthbook_integration")

    _refresh_stop.clear()
    _refresh_thread = threading.Thread(target=_refresh_loop, name="growthbook-refresh", daemon=True)
    _refresh_thread.start()

    _initialized = True
    logger.info(f"Experimentation integration test: gate 'test_growthbook_integration' = {test_gate_result}")


def _record_exposure(user_id: int, experiment: Experiment[Any], result: Result[Any], **_: Any) -> None:
    data = {
        "experiment_name": experiment.name,
        "variation_key": result.key,
        "variation_name": result.name,
        "hash_attribute": result.hashAttribute,
        "hash_value": result.hashValue,
        "bucket": result.bucket,
        "in_experiment": result.inExperiment,
        "hash_used": result.hashUsed,
        "sticky_bucket_used": result.stickyBucketUsed,
        "feature_id": result.featureId,
    }
    stmt = (
        insert(ExperimentExposure)
        .values(
            user_id=user_id,
            experiment_key=experiment.key,
            variation_id=result.variationId,
            source=ExposureSource.backend,
            data=data,
        )
        .on_conflict_do_nothing(constraint="uq_experiment_exposures_user_exp_var")
    )
    with session_scope() as session:
        session.execute(stmt)


def _record_feature_usage(user_id: int, key: str, result: FeatureResult[Any], **_: Any) -> None:
    with session_scope() as session:
        session.add(FeatureUsage(user_id=user_id, feature_key=key, value=result.value))


def targeting_attributes_sql(user_id: SQLColumnExpression[int]) -> dict[str, ColumnElement[Any]]:
    """
    The GrowthBook targeting attributes of a logged-in user, as SQL over a user id column. This is the single
    definition of what we target on: get_targeting_attributes() evaluates it for one user, and experimentation_sql
    compiles flag conditions against it.

    Any attribute added here should also be declared under SDK Configuration -> Attributes in GrowthBook.
    """
    # aliased so these never correlate with the same tables in a caller's query
    user = aliased(User)
    volunteer = aliased(Volunteer)
    badge = aliased(UserBadge)
    return {
        "id": cast(user_id, String),
        "logged_in": true(),
        "is_volunteer": exists().where(volunteer.user_id == user_id, volunteer.stopped_volunteering.is_(None)),
        "is_beta": exists().where(user.id == user_id, user.has_opted_in_to_beta_features),
        "is_patron": exists().where(badge.user_id == user_id, badge.badge_id == "patron"),
    }


def get_targeting_attributes(user_id: int | None) -> dict[str, Any]:
    """
    The GrowthBook targeting attributes for a user, or for a logged-out session when user_id is None. The backend
    evaluates with these, and clients get them verbatim via the GetFeatureFlagAttributes API.
    """
    if user_id is None:
        return {"logged_in": False}
    attributes = targeting_attributes_sql(literal(user_id, BigInteger))
    with session_scope() as session:
        row = session.execute(select(*(value.label(key) for key, value in attributes.items()))).one()
    return dict(row._mapping)


def _create_evaluator(user_id: int | None, attributes: dict[str, Any], snapshot: _Snapshot | None = None) -> GrowthBook:
    """
    Build a per-request GrowthBook evaluator over the given feature snapshot, or the current one.

    Pass user_id=None for an anonymous (logged-out) evaluation: with no `id` attribute GrowthBook
    can't bucket the user, so experiments and percentage rollouts are skipped and flags fall
    through to their defaults. No exposure or usage is recorded without a user.

    Reads the in-memory snapshot maintained by the background refresh thread - never does HTTP
    from the request path. Constructing without `client_key` keeps the GrowthBook a pure
    evaluator: no callback registration on the library's process-wide singleton. The caller is
    responsible for caching this for the lifetime of a request.
    """
    if not _initialized:
        raise ExperimentationNotInitializedError(
            "Experimentation is not initialized - call setup_experimentation() first"
        )
    if snapshot is None:
        snapshot = _snapshot

    def on_experiment_viewed(experiment: Experiment[Any], result: Result[Any], **kwargs: Any) -> None:
        if user_id is not None:
            _record_exposure(user_id, experiment, result)

    def on_feature_usage(key: str, result: FeatureResult[Any], *args: Any, **kwargs: Any) -> None:
        if user_id is not None:
            _record_feature_usage(user_id, key, result)

    return GrowthBook(
        attributes=attributes,
        features=snapshot.features,
        saved_groups=snapshot.saved_groups,
        on_experiment_viewed=on_experiment_viewed,
        on_feature_usage=on_feature_usage,
    )


# Building an evaluator parses every feature, and global flags are read on hot paths (the trace sampler reads one
# for every root span), so each thread keeps one and rebuilds it only when a refresh brings a new snapshot.
_global_evaluator_cache = threading.local()


def _global_evaluator() -> GrowthBook:
    """An anonymous evaluator for flag evaluation with no user/request context."""
    snapshot = _snapshot
    cached = getattr(_global_evaluator_cache, "value", None)
    if cached is None or cached[0] != snapshot.version:
        cached = (snapshot.version, _create_evaluator(None, {}, snapshot))
        _global_evaluator_cache.value = cached
    return cached[1]


# Single home of the gating logic, shared by the global functions below and by CouchersContext (which
# passes its own cached per-request evaluator). get_evaluator stays lazy - skipped in file-override mode.
def _feature_value[T](flag_key: str, default: T, get_evaluator: Callable[[], GrowthBook]) -> T:
    if config.FEATURE_FLAGS_FILE_OVERRIDE_PATH:
        return _load_local_flags(config.FEATURE_FLAGS_FILE_OVERRIDE_PATH).get(flag_key, default)  # type: ignore[no-any-return]
    result = get_evaluator().eval_feature(flag_key)
    value = default if result.value is None else result.value
    metrics.observe_feature_flag_evaluation(flag_key, result.source, value)
    return value


# Global (no-user) flag evaluation. Use these ONLY when there is genuinely no user to evaluate for and
# no way to thread one through - per-user evaluation is impossible here, not merely that you don't
# expect the value to vary per user. If a user is (or could reasonably be) available, use the
# CouchersContext methods instead: only the per-user path does percentage rollouts, experiments, and
# feature-usage tracking. With no user to bucket, rollouts and experiments are skipped and flags fall
# through to their in-code defaults unless a rule forces a value globally.
def get_global_boolean_value(flag_key: str, default: bool) -> bool:
    return _feature_value(flag_key, default, _global_evaluator)


def get_global_string_value(flag_key: str, default: str) -> str:
    return _feature_value(flag_key, default, _global_evaluator)


def get_global_integer_value(flag_key: str, default: int) -> int:
    return _feature_value(flag_key, default, _global_evaluator)


def get_global_float_value(flag_key: str, default: float) -> float:
    return _feature_value(flag_key, default, _global_evaluator)


def get_global_object_value[T](flag_key: str, default: T) -> T:
    return _feature_value(flag_key, default, _global_evaluator)
