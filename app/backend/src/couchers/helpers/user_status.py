from sqlalchemy import select
from sqlalchemy.orm import Session

from couchers.models import User, UserStatus, UserStatusPeriod
from couchers.utils import now


def set_user_status(
    session: Session, user: User, status: UserStatus, active: bool, *, by_user_id: int, comment: str | None = None
) -> None:
    """Sets or lifts one of the user's statuses, opening or closing its period."""
    since = now() if active else None
    match status:
        case UserStatus.banned:
            was_set = user.banned_at is not None
            user.banned_at = since
        case UserStatus.shadowed:
            was_set = user.shadowed_at is not None
            user.shadowed_at = since
        case UserStatus.deleted:
            was_set = user.deleted_at is not None
            user.deleted_at = since

    period = session.execute(
        select(UserStatusPeriod)
        .where(UserStatusPeriod.user_id == user.id)
        .where(UserStatusPeriod.status == status)
        .where(UserStatusPeriod.time_ended.is_(None))
    ).scalar_one_or_none()
    if was_set != (period is not None):
        raise Exception(f"User {user.id} is out of step with their {status.name} periods")

    if since and not period:
        session.add(
            UserStatusPeriod(
                user_id=user.id,
                status=status,
                time_started=since,
                started_by_user_id=by_user_id,
                started_comment=comment,
            )
        )
    elif not since and period:
        period.time_ended = now()
        period.ended_by_user_id = by_user_id
        period.ended_comment = comment
