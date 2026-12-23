from datetime import UTC, date, datetime, time
from decimal import Decimal
from zoneinfo import ZoneInfo

import babel

from couchers.i18n.localize import (
    localize_currency,
    localize_date,
    localize_datetime,
    localize_datetime_range,
    localize_list,
    localize_time,
    localize_timezone,
    try_localize_language_name_from_iso639,
    try_localize_region_name_from_iso3166,
)

# Our "en" locale uses Babel "en-001" locale (international English) for formatting
babel_en_us = babel.Locale.parse("en_US")
babel_en_intl = babel.Locale.parse("en_001")
babel_es = babel.Locale.parse("es")
babel_fr = babel.Locale.parse("fr")
babel_zh = babel.Locale.parse("zh")
babel_zh_hant = babel.Locale.parse("zh_Hant")


def test_localize_language_name() -> None:
    assert try_localize_language_name_from_iso639("en", [babel_en_intl]) == "English"
    assert try_localize_language_name_from_iso639("es", [babel_en_intl]) == "Spanish"

    assert try_localize_language_name_from_iso639("en", [babel_es]) == "inglés"
    assert try_localize_language_name_from_iso639("es", [babel_es]) == "español"

    assert try_localize_language_name_from_iso639("en", [babel_es], standalone=True) == "Inglés"  # Sentence case
    assert try_localize_language_name_from_iso639("eng", [babel_es]) == "inglés"  # ISO639-3 code
    assert try_localize_language_name_from_iso639("xx", [babel_en_intl]) is None


def test_localize_region_name() -> None:
    assert try_localize_region_name_from_iso3166("US", [babel_en_intl]) == "United States"
    assert try_localize_region_name_from_iso3166("DE", [babel_en_intl]) == "Germany"

    assert try_localize_region_name_from_iso3166("US", [babel_es]) == "Estados Unidos"
    assert try_localize_region_name_from_iso3166("DE", [babel_es]) == "Alemania"

    assert try_localize_region_name_from_iso3166("USA", [babel_en_intl]) == "United States"  # alpha3 code

    assert try_localize_region_name_from_iso3166("xx", [babel_en_intl]) is None


def test_localize_currency() -> None:
    assert localize_currency(Decimal("25.50"), "USD", babel_en_intl) == "US$25.50"
    assert localize_currency(Decimal("25.50"), "USD", babel_en_us) == "$25.50"
    assert localize_currency(Decimal("25.50"), "EUR", babel_en_intl) == "€25.50"
    assert localize_currency(Decimal("25.50"), "USD", babel_fr) == "25,50\xa0$US"
    assert localize_currency(Decimal("1234.5"), "EUR", babel_es) == "1.234,50\xa0€"

    # Whole amounts drop their decimals unless asked to keep them
    assert localize_currency(25, "USD", babel_en_intl) == "US$25"
    assert localize_currency(Decimal("25.00"), "USD", babel_en_intl) == "US$25"
    assert localize_currency(25, "USD", babel_en_intl, keep_trailing_zeros=True) == "US$25.00"


def test_localize_date() -> None:
    assert localize_date(date(2000, 1, 2), babel_en_intl) == "2 January 2000"
    assert localize_date(date(2000, 1, 2), babel_en_us) == "January 2, 2000"
    assert localize_date(date(2000, 1, 2), babel_es, abbrev=True) == "2 ene 2000"
    assert localize_date(date(2000, 1, 2), babel_fr, with_day_of_week=True) == "dimanche 2 janvier 2000"
    assert (
        localize_date(date(2000, 1, 2), babel_fr, with_day_of_week=True, standalone=True) == "Dimanche 2 janvier 2000"
    )
    assert localize_date(date(2000, 1, 2), babel_zh, with_year=False) == "1月2日"
    assert localize_date(date(2000, 1, 2), babel_en_intl, with_year=False, with_day_of_week=True) == "Sunday, 2 January"


def test_localize_time() -> None:
    assert localize_time(time(14, 5), babel_en_intl) == "2:05 pm"
    assert localize_time(time(14, 5), babel_fr) == "14:05"
    assert localize_time(time(14, 5), babel_es, with_seconds=True) == "14:05:00"


def test_localize_datetime() -> None:
    value = datetime(2000, 1, 2, 14, 5, tzinfo=UTC)
    assert localize_datetime(value, babel_en_intl) == "2 January 2000, 2:05 pm"
    assert localize_datetime(value, babel_en_us) == "January 2, 2000, 2:05 PM"
    assert localize_datetime(value, babel_fr) == "2 janvier 2000, 14:05"

    value_non_utc = datetime(2000, 1, 2, 14, 5, tzinfo=ZoneInfo("Etc/GMT-2"))
    assert localize_datetime(value_non_utc, babel_en_intl) == "2 January 2000, 2:05 pm"

    assert localize_datetime(value, babel_en_intl, abbrev=True) == "2 Jan 2000, 2:05 pm"
    assert localize_datetime(value, babel_en_intl, with_year=False) == "2 January, 2:05 pm"
    assert localize_datetime(value, babel_en_intl, with_day_of_week=True) == "Sunday, 2 January 2000, 2:05 pm"
    assert localize_datetime(value, babel_en_intl, with_seconds=True) == "2 January 2000, 2:05:00 pm"
    assert (
        localize_datetime(value, babel_fr, with_day_of_week=True, standalone=True) == "Dimanche 2 janvier 2000, 14:05"
    )


def test_localize_datetime_range() -> None:
    start = datetime(2000, 1, 2, 14, 5, tzinfo=UTC)
    end_same_day = datetime(2000, 1, 2, 15, 30, tzinfo=UTC)
    end_other_day = datetime(2000, 1, 4, 9, 0, tzinfo=UTC)

    # Same day: the date is shown once, with a time range
    assert (
        localize_datetime_range(start, end_same_day, babel_en_intl) == "2 January 2000, 2:05\u2009–\u20093:30\u202fpm"
    )
    assert localize_datetime_range(start, end_same_day, babel_en_us) == "January 2, 2000, 2:05\u2009–\u20093:30\u202fPM"
    assert localize_datetime_range(start, end_same_day, babel_fr) == "2 janvier 2000, 14:05\u2009–\u200915:30"
    assert localize_datetime_range(start, end_same_day, babel_zh) == "2000年1月2日 14:05–15:30"
    # zh_Hant's 12-hour interval formats use flexible day periods ("B"), which babel's format_interval can't handle
    assert localize_datetime_range(start, end_same_day, babel_zh_hant) == "2000年1月2日 下午2:05至3:30"

    # Different days: both ends are shown in full
    assert (
        localize_datetime_range(start, end_other_day, babel_en_intl)
        == "2 January 2000, 2:05 pm\u2009–\u20094 January 2000, 9:00 am"
    )

    assert (
        localize_datetime_range(start, end_same_day, babel_en_intl, abbrev=True, with_year=False, with_day_of_week=True)
        == "Sun, 2 Jan, 2:05\u2009–\u20093:30\u202fpm"
    )

    assert (
        localize_datetime_range(start, end_same_day, babel_fr, with_day_of_week=True, standalone=True)
        == "Dimanche 2 janvier 2000, 14:05\u2009–\u200915:30"
    )


def test_localize_timezone() -> None:
    assert localize_timezone(ZoneInfo("Europe/London"), [babel_en_intl]) == "United Kingdom Time"
    assert localize_timezone(ZoneInfo("Europe/London"), [babel_es]) == "hora de Reino Unido"


def test_localize_list() -> None:
    abc = ["a", "b", "c"]
    assert localize_list(abc, [babel_en_intl]) == "a, b and c"
    assert localize_list(abc, [babel_es]) == "a, b y c"
    assert localize_list(abc, [babel_zh]) == "a、b和c"
