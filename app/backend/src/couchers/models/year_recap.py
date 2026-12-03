from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, UniqueConstraint
from sqlalchemy import LargeBinary as Binary
from sqlalchemy.orm import Mapped, mapped_column

from couchers.models.base import Base


class YearRecapSnapshot(Base, kw_only=True):
    """
    A member's year recap, saved when worked out so a launch-day rush doesn't redo it on every open. See
    docs/year_recap.md
    """

    __tablename__ = "year_recap_snapshots"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, init=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    year: Mapped[int] = mapped_column(Integer)
    computed: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # YEAR_RECAP_VERSION it was worked out with
    version: Mapped[int] = mapped_column(Integer)
    # serialized account_pb2.YearRecap
    data: Mapped[bytes] = mapped_column(Binary)

    __table_args__ = (UniqueConstraint("user_id", "year"),)
