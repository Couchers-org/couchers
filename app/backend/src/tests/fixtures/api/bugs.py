from collections.abc import Sequence
from contextlib import contextmanager
from datetime import datetime
from typing import cast
from uuid import UUID

import grpc
from google.protobuf import empty_pb2, timestamp_pb2

from couchers.proto import bugs_pb2, bugs_pb2_grpc
from couchers.proto.google.api import httpbody_pb2
from couchers.servicers.bugs import Bugs
from tests.fixtures.sessions import FakeChannel


def _timestamp(value: datetime | None) -> timestamp_pb2.Timestamp | None:
    if value is None:
        return None
    ts = timestamp_pb2.Timestamp()
    ts.FromDatetime(value)
    return ts


@contextmanager
def _bugs_session(token: str | None):
    channel = FakeChannel(token)
    bugs_pb2_grpc.add_BugsServicer_to_server(Bugs(), cast(grpc.Server, channel))
    yield bugs_pb2_grpc.BugsStub(cast(grpc.Channel, channel))


def version(*, token: str | None = None) -> bugs_pb2.VersionInfo:
    with _bugs_session(token) as session:
        res: bugs_pb2.VersionInfo = session.Version(empty_pb2.Empty())
    return res


def report_bug(
    *,
    token: str | None = None,
    subject: str = "test subject",
    description: str = "test description",
    results: str = "test results",
    frontend_version: str = "test frontend_version",
    user_agent: str = "test user_agent",
    page: str = "test page",
    # (width, height)
    screen_resolution: tuple[int, int] | None = None,
    sentry_replay_id: str | None = None,
) -> bugs_pb2.ReportBugRes:
    with _bugs_session(token) as session:
        res: bugs_pb2.ReportBugRes = session.ReportBug(
            bugs_pb2.ReportBugReq(
                subject=subject,
                description=description,
                results=results,
                frontend_version=frontend_version,
                user_agent=user_agent,
                page=page,
                screen_resolution=(
                    bugs_pb2.ScreenResolution(width=screen_resolution[0], height=screen_resolution[1])
                    if screen_resolution is not None
                    else None
                ),
                sentry_replay_id=sentry_replay_id,
            )
        )
    return res


def status(*, token: str | None = None, nonce: str = "") -> bugs_pb2.StatusRes:
    with _bugs_session(token) as session:
        res: bugs_pb2.StatusRes = session.Status(bugs_pb2.StatusReq(nonce=nonce))
    return res


def get_descriptors(*, token: str | None = None) -> httpbody_pb2.HttpBody:
    with _bugs_session(token) as session:
        res: httpbody_pb2.HttpBody = session.GetDescriptors(empty_pb2.Empty())
    return res


def report_diagnostics(
    *,
    token: str | None = None,
    frontend_version: str = "",
    infos: Sequence[bugs_pb2.DiagnosticInfo] = (),
) -> None:
    with _bugs_session(token) as session:
        session.ReportDiagnostics(bugs_pb2.ReportDiagnosticsReq(frontend_version=frontend_version, infos=infos))


def check_native_status(
    *,
    token: str | None = None,
    eas_client_id: UUID | None = None,
    platform: str = "",
    user_state: str = "",
    app_version: str = "",
    runtime_version: str = "",
    update_id: str = "",
    launch_source: str = "",
    embedded_created_at: datetime | None = None,
    created_at: datetime | None = None,
) -> bugs_pb2.CheckNativeStatusRes:
    with _bugs_session(token) as session:
        res: bugs_pb2.CheckNativeStatusRes = session.CheckNativeStatus(
            bugs_pb2.CheckNativeStatusReq(
                eas_client_id=str(eas_client_id) if eas_client_id is not None else "",
                platform=platform,
                user_state=user_state,
                app_version=app_version,
                runtime_version=runtime_version,
                update_id=update_id,
                launch_source=launch_source,
                embedded_created_at=_timestamp(embedded_created_at),
                created_at=_timestamp(created_at),
            )
        )
    return res


def evaluate_feature_flag(*, token: str | None = None, flag_key: str) -> bugs_pb2.EvaluateFeatureFlagRes:
    with _bugs_session(token) as session:
        res: bugs_pb2.EvaluateFeatureFlagRes = session.EvaluateFeatureFlag(
            bugs_pb2.EvaluateFeatureFlagReq(flag_key=flag_key)
        )
    return res


def log_experiment_exposure(
    *,
    token: str | None = None,
    experiment_key: str,
    experiment_name: str = "",
    variation_id: int = 0,
    variation_key: str = "",
    variation_name: str = "",
    hash_attribute: str = "",
    hash_value: str = "",
    feature_id: str = "",
    in_experiment: bool = False,
    # None leaves the optional field unset.
    bucket: float | None = None,
    hash_used: bool | None = None,
    sticky_bucket_used: bool | None = None,
) -> None:
    with _bugs_session(token) as session:
        session.LogExperimentExposure(
            bugs_pb2.LogExperimentExposureReq(
                experiment_key=experiment_key,
                experiment_name=experiment_name,
                variation_id=variation_id,
                variation_key=variation_key,
                variation_name=variation_name,
                hash_attribute=hash_attribute,
                hash_value=hash_value,
                feature_id=feature_id,
                in_experiment=in_experiment,
                bucket=bucket,
                hash_used=hash_used,
                sticky_bucket_used=sticky_bucket_used,
            )
        )


def get_feature_flag_attributes(*, token: str | None = None) -> bugs_pb2.GetFeatureFlagAttributesRes:
    with _bugs_session(token) as session:
        res: bugs_pb2.GetFeatureFlagAttributesRes = session.GetFeatureFlagAttributes(empty_pb2.Empty())
    return res
