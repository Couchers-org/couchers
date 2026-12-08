import json
from datetime import date

import pytest
from google.protobuf import empty_pb2
from growthbook.common_types import FeatureResult
from sqlalchemy import select

from couchers import experimentation
from couchers.config import config
from couchers.context import make_background_user_context, make_logged_out_context
from couchers.db import session_scope
from couchers.experimentation import (
    GrowthBookUnavailableError,
    _load_local_flags,
    _record_feature_usage,
    get_targeting_attributes,
    setup_experimentation,
)
from couchers.i18n import LocalizationContext
from couchers.metrics import feature_flag_evaluations_counter
from couchers.models import UserBadge
from couchers.models.logging import ExperimentExposure, ExposureSource, FeatureUsage
from couchers.proto import account_pb2, bugs_pb2
from tests.fixtures.db import generate_user, make_volunteer
from tests.fixtures.feature_flags import FeatureFlags, Flags
from tests.fixtures.sessions import account_session, bugs_session


def _flag_eval_count(flag_key: str, source: str, value: str) -> float:
    return sum(
        s.value
        for m in feature_flag_evaluations_counter.collect()
        for s in m.samples
        if s.name == "couchers_feature_flag_evaluations_total"
        and s.labels.get("flag_key") == flag_key
        and s.labels.get("source") == source
        and s.labels.get("value") == value
    )


# Raw GrowthBook feature definitions for exercising the framework's own bucketing/exposure mechanics.
# Most tests just need feature_flags.set(key, value); these go through feature_flags.set_definition().
# A rollout with explicit coverage: bucketing needs a hash, so anonymous (logged-out) users are
# excluded even at 100% coverage and get the feature's default value instead.
_ROLLOUT_FLAG = {"defaultValue": "control", "rules": [{"force": "treatment", "coverage": 1.0}]}
# A global force with no coverage: applies to everyone, including anonymous users.
_GLOBAL_FORCE_FLAG = {"defaultValue": False, "rules": [{"force": True}]}
# An actual experiment: a logged-in user gets bucketed (coverage 1), which fires the exposure callback.
_EXPERIMENT_FLAG = {
    "defaultValue": "control",
    "rules": [{"key": "my_experiment", "variations": ["control", "treatment"], "coverage": 1.0}],
}

# Forced on only for current volunteers, via the is_volunteer targeting attribute.
_VOLUNTEERS_FLAG = {"defaultValue": False, "rules": [{"condition": {"is_volunteer": True}, "force": True}]}


def test_logged_in_user_is_bucketed_into_rollout(db, feature_flags: FeatureFlags):
    feature_flags.set_definition("rollout_flag", _ROLLOUT_FLAG)
    user, _ = generate_user()
    context = make_background_user_context(user.id)
    assert context.get_string_value("rollout_flag", "fallback") == "treatment"


def test_anonymous_user_excluded_from_rollout_gets_feature_default(feature_flags: FeatureFlags):
    feature_flags.set_definition("rollout_flag", _ROLLOUT_FLAG)
    context = make_logged_out_context(LocalizationContext.en_utc())
    # Previously this raised NotLoggedInContextException via context.user_id.
    assert context.get_string_value("rollout_flag", "fallback") == "control"


def test_anonymous_user_still_gets_global_force_on_flag(feature_flags: FeatureFlags):
    feature_flags.set_definition("global_flag", _GLOBAL_FORCE_FLAG)
    context = make_logged_out_context(LocalizationContext.en_utc())
    assert context.get_boolean_value("global_flag", default=False) is True


def test_unknown_feature_returns_in_code_default(feature_flags: FeatureFlags):
    context = make_logged_out_context(LocalizationContext.en_utc())
    assert context.get_string_value("does_not_exist", "my_default") == "my_default"


def test_evaluating_an_experiment_flag_records_exactly_one_exposure(db, feature_flags: FeatureFlags):
    # Evaluating an experiment-backed flag for a bucketed user records exactly one exposure - this is
    # the whole point of per-flag evaluation: exposure is logged only for flags the user actually hits.
    feature_flags.set_definition("experiment_flag", _EXPERIMENT_FLAG)
    user, _ = generate_user()
    context = make_background_user_context(user.id)
    assert context.get_object_value("experiment_flag", "control") in {"control", "treatment"}

    with session_scope() as session:
        rows = session.execute(select(ExperimentExposure).where(ExperimentExposure.user_id == user.id)).scalars().all()
        assert len(rows) == 1
        assert rows[0].experiment_key == "my_experiment"
        assert rows[0].source == ExposureSource.backend


def test_targeting_attributes(db):
    user, _ = generate_user()
    volunteer, _ = generate_user()
    past_volunteer, _ = generate_user()
    with session_scope() as session:
        session.add(make_volunteer(user_id=volunteer.id, role="Tester", started_volunteering=date(2020, 1, 1)))
        session.add(
            make_volunteer(
                user_id=past_volunteer.id,
                role="Tester",
                started_volunteering=date(2020, 1, 1),
                stopped_volunteering=date(2021, 1, 1),
            )
        )

    assert get_targeting_attributes(None) == {"logged_in": False}
    assert get_targeting_attributes(user.id) == {
        "id": str(user.id),
        "logged_in": True,
        "is_volunteer": False,
        "is_beta": False,
        "is_patron": False,
    }
    assert get_targeting_attributes(volunteer.id) == {
        "id": str(volunteer.id),
        "logged_in": True,
        "is_volunteer": True,
        "is_beta": False,
        "is_patron": False,
    }
    assert get_targeting_attributes(past_volunteer.id) == {
        "id": str(past_volunteer.id),
        "logged_in": True,
        "is_volunteer": False,
        "is_beta": False,
        "is_patron": False,
    }


def test_targeting_attributes_is_beta(db):
    user, token = generate_user()
    with account_session(token) as account:
        account.SetBetaFeaturesOptIn(account_pb2.SetBetaFeaturesOptInReq(beta_features_opt_in=True))
    assert get_targeting_attributes(user.id)["is_beta"] is True


def test_targeting_attributes_is_patron(db):
    patron, _ = generate_user()
    user, _ = generate_user()
    with session_scope() as session:
        session.add(UserBadge(user_id=patron.id, badge_id="patron"))

    assert get_targeting_attributes(patron.id)["is_patron"] is True
    assert get_targeting_attributes(user.id)["is_patron"] is False


def test_flag_targeted_at_beta_users(db, feature_flags: FeatureFlags):
    feature_flags.set_definition(
        "beta_flag", {"defaultValue": False, "rules": [{"condition": {"is_beta": True}, "force": True}]}
    )
    user, token = generate_user()
    assert make_background_user_context(user.id).get_boolean_value("beta_flag", default=False) is False
    with account_session(token) as account:
        account.SetBetaFeaturesOptIn(account_pb2.SetBetaFeaturesOptInReq(beta_features_opt_in=True))
    assert make_background_user_context(user.id).get_boolean_value("beta_flag", default=False) is True


def test_flag_targeted_at_volunteers(db, feature_flags: FeatureFlags):
    feature_flags.set_definition("volunteers_flag", _VOLUNTEERS_FLAG)
    user, _ = generate_user()
    volunteer, _ = generate_user()
    with session_scope() as session:
        session.add(make_volunteer(user_id=volunteer.id, role="Tester", started_volunteering=date(2020, 1, 1)))

    assert make_background_user_context(volunteer.id).get_boolean_value("volunteers_flag", default=False) is True
    assert make_background_user_context(user.id).get_boolean_value("volunteers_flag", default=False) is False
    logged_out = make_logged_out_context(LocalizationContext.en_utc())
    assert logged_out.get_boolean_value("volunteers_flag", default=False) is False


def test_get_feature_flag_attributes_servicer(db):
    user, token = generate_user()
    with bugs_session(token) as bugs:
        res = bugs.GetFeatureFlagAttributes(empty_pb2.Empty())
    assert json.loads(res.attributes_json) == {
        "id": str(user.id),
        "logged_in": True,
        "is_volunteer": False,
        "is_beta": False,
        "is_patron": False,
    }

    with bugs_session() as bugs:
        res = bugs.GetFeatureFlagAttributes(empty_pb2.Empty())
    assert json.loads(res.attributes_json) == {"logged_in": False}


def test_evaluate_feature_flag_servicer_returns_value(feature_flags: FeatureFlags, db):
    feature_flags.set("global_flag", True)
    with bugs_session() as bugs:
        res = bugs.EvaluateFeatureFlag(bugs_pb2.EvaluateFeatureFlagReq(flag_key="global_flag"))
    assert res.value.bool_value is True


def test_evaluate_feature_flag_servicer_unknown_leaves_value_unset(feature_flags: FeatureFlags, db):
    with bugs_session() as bugs:
        res = bugs.EvaluateFeatureFlag(bugs_pb2.EvaluateFeatureFlagReq(flag_key="does_not_exist"))
    assert not res.HasField("value")


def _get_usage(session, user_id):
    return (
        session.execute(select(FeatureUsage).where(FeatureUsage.user_id == user_id).order_by(FeatureUsage.id))
        .scalars()
        .all()
    )


def test_record_feature_usage_appends_a_row(db):
    _record_feature_usage(1, "my_feature", FeatureResult(value=True, source="defaultValue"))

    with session_scope() as session:
        rows = _get_usage(session, 1)
        assert len(rows) == 1
        assert rows[0].feature_key == "my_feature"
        assert rows[0].value is True
        assert rows[0].time is not None


def test_record_feature_usage_appends_a_row_per_check(db):
    # every check appends - the log is append-only, not deduplicated per (user, feature)
    _record_feature_usage(1, "my_feature", FeatureResult(value="first", source="force"))
    _record_feature_usage(1, "my_feature", FeatureResult(value="second", source="force"))

    with session_scope() as session:
        rows = _get_usage(session, 1)
        assert len(rows) == 2
        assert [row.value for row in rows] == ["first", "second"]


def test_record_feature_usage_records_each_user_and_feature(db):
    _record_feature_usage(1, "feature_a", FeatureResult(value=1, source="force"))
    _record_feature_usage(1, "feature_b", FeatureResult(value=2, source="force"))
    _record_feature_usage(2, "feature_a", FeatureResult(value=3, source="force"))

    with session_scope() as session:
        assert {row.feature_key for row in _get_usage(session, 1)} == {"feature_a", "feature_b"}
        assert len(_get_usage(session, 2)) == 1


def test_record_feature_usage_none_value(db):
    # unknown features evaluate to a None value - must persist without violating NOT NULL
    _record_feature_usage(1, "unknown_feature", FeatureResult(value=None, source="unknownFeature"))

    with session_scope() as session:
        rows = _get_usage(session, 1)
        assert len(rows) == 1
        assert rows[0].value is None


def test_global_evaluation_excluded_from_rollout_gets_feature_default(feature_flags: FeatureFlags):
    # global (no-user) evaluation can't bucket into a rollout, so it gets the feature default
    feature_flags.set_definition("rollout_flag", _ROLLOUT_FLAG)
    assert experimentation.get_global_string_value("rollout_flag", "fallback") == "control"


def test_global_evaluation_gets_global_force_on_flag(feature_flags: FeatureFlags):
    feature_flags.set_definition("global_flag", _GLOBAL_FORCE_FLAG)
    assert experimentation.get_global_boolean_value("global_flag", default=False) is True


def test_global_evaluation_unknown_feature_returns_in_code_default(feature_flags: FeatureFlags):
    assert experimentation.get_global_string_value("does_not_exist", "my_default") == "my_default"


def test_global_evaluation_follows_snapshot_refresh(feature_flags: FeatureFlags):
    feature_flags.set("refreshed_flag", "before")
    assert experimentation.get_global_string_value("refreshed_flag", "default") == "before"
    feature_flags.set("refreshed_flag", "after")
    assert experimentation.get_global_string_value("refreshed_flag", "default") == "after"


def test_evaluation_increments_metric_with_source_and_value(feature_flags: FeatureFlags):
    feature_flags.set("metric_flag", "yes")
    before = _flag_eval_count("metric_flag", "defaultValue", "yes")
    assert experimentation.get_global_string_value("metric_flag", "no") == "yes"
    assert _flag_eval_count("metric_flag", "defaultValue", "yes") == before + 1


def test_unknown_feature_increments_metric_with_unknown_source(feature_flags: FeatureFlags):
    before = _flag_eval_count("metric_unknown_flag", "unknownFeature", "fallback")
    assert experimentation.get_global_string_value("metric_unknown_flag", "fallback") == "fallback"
    assert _flag_eval_count("metric_unknown_flag", "unknownFeature", "fallback") == before + 1


@pytest.fixture
def setup_isolation(monkeypatch, tmp_path):
    """Run setup_experimentation() against a clean module state and a tmp cache path, and make sure the
    background refresh thread it starts is stopped afterwards."""
    monkeypatch.setattr(experimentation, "_initialized", False)
    monkeypatch.setattr(experimentation, "_last_fetch_time", None)
    monkeypatch.setattr(experimentation, "_snapshot", experimentation._snapshot)
    monkeypatch.setitem(config, "FEATURE_FLAGS_FILE_OVERRIDE_PATH", "")
    monkeypatch.setitem(config, "GROWTHBOOK_CACHE_PATH", str(tmp_path / "cache.json"))
    yield tmp_path / "cache.json"
    experimentation._refresh_stop.set()
    if experimentation._refresh_thread is not None:
        experimentation._refresh_thread.join(timeout=5)
    experimentation._refresh_stop.clear()
    experimentation._refresh_thread = None


def test_setup_writes_cache_and_records_fetch_time(setup_isolation, monkeypatch):
    cache = setup_isolation
    payload = {"features": {"f": {"defaultValue": True}}, "savedGroups": {}}
    monkeypatch.setattr(experimentation, "_fetch_features", lambda: payload)

    setup_experimentation()

    assert experimentation._snapshot.features == {"f": {"defaultValue": True}}
    assert experimentation.seconds_since_last_fetch() is not None
    written = json.loads(cache.read_text())
    assert written["response"] == payload
    assert "fetched_at" in written


def test_setup_falls_back_to_disk_cache_when_fetch_fails(setup_isolation, monkeypatch):
    cache = setup_isolation
    cached_payload = {"features": {"cached": {"defaultValue": "x"}}, "savedGroups": {}}
    cache.write_text(json.dumps({"fetched_at": 1000.0, "response": cached_payload}))
    monkeypatch.setattr(experimentation, "_fetch_features", lambda: None)

    setup_experimentation()

    assert experimentation._snapshot.features == {"cached": {"defaultValue": "x"}}
    # fetch time reflects the cached pull time, so staleness is large immediately
    staleness = experimentation.seconds_since_last_fetch()
    assert staleness is not None and staleness > 0


def test_setup_raises_when_fetch_fails_and_no_cache(setup_isolation, monkeypatch):
    monkeypatch.setattr(experimentation, "_fetch_features", lambda: None)

    with pytest.raises(GrowthBookUnavailableError):
        setup_experimentation()


def test_setup_raises_on_corrupt_cache(setup_isolation, monkeypatch):
    cache = setup_isolation
    cache.write_text("this is not json")
    monkeypatch.setattr(experimentation, "_fetch_features", lambda: None)

    with pytest.raises(json.JSONDecodeError):
        setup_experimentation()


def test_seconds_since_last_fetch_none_when_never_fetched(setup_isolation):
    assert experimentation.seconds_since_last_fetch() is None


def test_flags_value_returned(flags: Flags):
    flags.set_string("my_flag", "from_file")
    context = make_logged_out_context(LocalizationContext.en_utc())
    assert context.get_string_value("my_flag", "fallback") == "from_file"


def test_flags_missing_key_returns_in_code_default(flags: Flags):
    context = make_logged_out_context(LocalizationContext.en_utc())
    assert context.get_string_value("missing_flag", "fallback") == "fallback"


def test_flags_boolean_value(flags: Flags):
    flags.set_boolean("bool_flag", False)
    context = make_logged_out_context(LocalizationContext.en_utc())
    assert context.get_boolean_value("bool_flag", default=True) is False


def test_load_local_flags_from_file(tmp_path):
    path = tmp_path / "flags.json"
    path.write_text(json.dumps({"flag_a": True, "flag_b": "hello", "flag_c": 42}))
    assert _load_local_flags(str(path)) == {"flag_a": True, "flag_b": "hello", "flag_c": 42}


def test_load_local_flags_rejects_non_object(tmp_path):
    path = tmp_path / "flags.json"
    path.write_text(json.dumps(["not", "an", "object"]))
    with pytest.raises(ValueError, match="must contain a JSON object"):
        _load_local_flags(str(path))


def test_setup_in_local_file_mode_loads_file_and_skips_growthbook(monkeypatch, tmp_path):
    path = tmp_path / "flags.json"
    path.write_text(json.dumps({"flag_x": "from_file"}))
    monkeypatch.setattr(experimentation, "_initialized", False)
    monkeypatch.setitem(config, "FEATURE_FLAGS_FILE_OVERRIDE_PATH", str(path))
    # If GrowthBook were touched, this would blow up.
    monkeypatch.setattr(experimentation, "_fetch_features", lambda: pytest.fail("GrowthBook should not be touched"))

    setup_experimentation()

    assert _load_local_flags(str(path)) == {"flag_x": "from_file"}
    assert experimentation._refresh_thread is None
