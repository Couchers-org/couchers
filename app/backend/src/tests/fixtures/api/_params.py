"""
Helpers for encoding API wrapper parameters into protobuf request fields.
"""

from datetime import date, datetime
from enum import Enum
from typing import Literal

from google.protobuf import timestamp_pb2, wrappers_pb2

from couchers.utils import Timestamp_from_datetime, date_to_api, utf16_length


class _Default(Enum):
    DEFAULT = "DEFAULT"

    def __repr__(self) -> str:
        return "DEFAULT"


# Sentinel default for parameters whose neutral default must be computed at call time,
# so that explicitly passing None still leaves the field unset in the request.
DEFAULT = _Default.DEFAULT

type Default = Literal[_Default.DEFAULT]


def string_value(value: str | None) -> wrappers_pb2.StringValue | None:
    return wrappers_pb2.StringValue(value=value) if value is not None else None


def int64_value(value: int | None) -> wrappers_pb2.Int64Value | None:
    return wrappers_pb2.Int64Value(value=value) if value is not None else None


def uint32_value(value: int | None) -> wrappers_pb2.UInt32Value | None:
    return wrappers_pb2.UInt32Value(value=value) if value is not None else None


def bool_value(value: bool | None) -> wrappers_pb2.BoolValue | None:
    return wrappers_pb2.BoolValue(value=value) if value is not None else None


def timestamp(value: datetime | None) -> timestamp_pb2.Timestamp | None:
    return Timestamp_from_datetime(value) if value is not None else None


def date_string(value: date | str | None) -> str | None:
    if value is None:
        return None
    return value if isinstance(value, str) else date_to_api(value)


def pad_to_valid_utf16_length(text: str, min_length: int) -> str:
    """Pads text until it is at least min_length UTF-16 code units long."""
    while utf16_length(text) < min_length:
        text += " padding"
    return text
