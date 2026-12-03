"""
Which country a point is in, using the time zone areas we already have.

Every IANA time zone belongs to one country (tzdata's zone.tab), so we find the time zone a point is in and map it.
Kosovo has no zone of its own (it's inside Europe/Belgrade, which maps to Serbia), so points in that zone are also
checked against Kosovo's outline. See docs/year_recap.md.
"""

import functools
from importlib.resources import files

from shapely.geometry import Point, shape
from shapely.geometry.base import BaseGeometry
from sqlalchemy import ScalarSelect, select
from sqlalchemy.orm import InstrumentedAttribute
from sqlalchemy.sql import func

from couchers.models import TimezoneArea
from couchers.models.base import Geom
from couchers.resources import get_kosovo_outline

KOSOVO_COUNTRY_CODE = "XK"
_KOSOVO_TIMEZONE = "Europe/Belgrade"


@functools.cache
def _timezone_countries() -> dict[str, str]:
    """{tzid: ISO 3166-1 alpha-2 code}, from tzdata's zone.tab"""
    zone_tab = files("tzdata").joinpath("zoneinfo", "zone.tab").read_text()
    countries = {}
    for line in zone_tab.splitlines():
        if not line or line.startswith("#"):
            continue
        country_code, _coordinates, tzid, *_comments = line.split("\t")
        countries[tzid] = country_code
    return countries


@functools.cache
def _kosovo_outline() -> BaseGeometry:
    return shape(get_kosovo_outline())


def timezone_for_geom(geom: InstrumentedAttribute[Geom]) -> ScalarSelect[str | None]:
    """The land time zone a point is in, as a scalar subquery. Etc/ zones (oceans) have no country, so are skipped."""
    return (
        select(TimezoneArea.tzid)
        .where(func.ST_Contains(TimezoneArea.geom, geom))
        .where(TimezoneArea.tzid.not_like("Etc/%"))
        .limit(1)
        .scalar_subquery()
    )


def country_for_point(tzid: str | None, lat: float, lng: float) -> str | None:
    """The ISO 3166-1 alpha-2 code of the country at (lat, lng), given the time zone it's in, or None if unknown"""
    if tzid is None:
        return None
    if tzid == _KOSOVO_TIMEZONE and _kosovo_outline().contains(Point(lng, lat)):
        return KOSOVO_COUNTRY_CODE
    return _timezone_countries().get(tzid)
