"""
Year recaps are worked out outside this service and saved with Editor.SaveYearRecaps. This serves them.
"""

from datetime import UTC, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from couchers.constants import YEAR_RECAP_END_DATE
from couchers.models import HostRequestStatus, YearRecapSnapshot
from couchers.proto import account_pb2

STAY_STATUSES = [HostRequestStatus.accepted, HostRequestStatus.confirmed]


def recap_year() -> int:
    return YEAR_RECAP_END_DATE.year


def recap_period_end() -> datetime:
    """When counting stops: the end of YEAR_RECAP_END_DATE (UTC)"""
    return datetime.combine(YEAR_RECAP_END_DATE + timedelta(days=1), time(), UTC)


def saved_recap(session: Session, user_id: int, year: int) -> account_pb2.YearRecap | None:
    data = session.execute(
        select(YearRecapSnapshot.data).where(YearRecapSnapshot.user_id == user_id).where(YearRecapSnapshot.year == year)
    ).scalar_one_or_none()
    return account_pb2.YearRecap.FromString(data) if data is not None else None
