from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, UniqueConstraint
from sqlalchemy import LargeBinary as Binary
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from couchers.models.base import Base


class YearRecapSnapshot(Base, kw_only=True):
    """A member's year recap, worked out outside this service and saved with Editor.SaveYearRecaps"""

    __tablename__ = "year_recap_snapshots"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, init=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    year: Mapped[int] = mapped_column(Integer)
    computed: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # set by whatever worked it out, to tell versions apart
    version: Mapped[int] = mapped_column(Integer)
    # serialized year_recap_pb2.YearRecap
    data: Mapped[bytes] = mapped_column(Binary)
    # plain words that don't depend on this year's enums, for comparing across years
    highlights: Mapped[dict[str, Any]] = mapped_column(JSONB)

    __table_args__ = (UniqueConstraint("user_id", "year"),)
