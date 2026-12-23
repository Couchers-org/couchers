"""
Defines low-level localization functions for strings, dates, etc.
Most code should use the higher-level couchers.i18n.LocalizationContext object.
"""

import re
from collections.abc import Sequence
from datetime import date, datetime, time, tzinfo
from decimal import Decimal
from typing import cast

import babel
import phonenumbers
from babel.dates import get_datetime_format, get_period_id, get_timezone_name, match_skeleton, parse_pattern
from babel.lists import format_list
from babel.numbers import NumberPattern, format_currency
from babel.numbers import parse_pattern as parse_number_pattern

from couchers.resources import get_region_code_iso3166_alpha3_to_alpha2


def localize_list(items: Sequence[str], locales: list[babel.Locale]) -> str:
    for locale in locales:
        try:
            return format_list(items, locale=locale)
        except ValueError:  # Raised if the locale doesn't support list formatting
            continue
    return format_list(items, locale=babel.Locale.parse("en"))


def try_localize_language_name_from_iso639(
    code: str, locales: list[babel.Locale], standalone: bool = False
) -> str | None:
    """
    Attempts to localize the name of a language expressed as an ISO639 code.

    Args:
        code: The ISO639 language code.
        locales: The acceptable locales to render the language name in.
        standalone: The result won't be part of a larger sentence and should be capitalized if the language has capitals.

    Returns:
        The localized name, or None if no localized name is available.
    """
    for locale in locales:
        try:
            name = babel.Locale.parse(code).get_language_name(locale)
            if name is None:
                continue
            return _capitalize_first_letter(name) if standalone else name
        except ValueError, babel.UnknownLocaleError:
            continue
    return None


def _capitalize_first_letter(text: str) -> str:
    # The Unicode CLDR returns a casing that allows embedding in a larger sentence, e.g. "español" or "mardi".
    # If we're displaying the text on its own, capitalize its first letter if applicable.
    # An LLM prompt revealed that this logic holds for all major languages,
    # and it is a no-op for scripts that don't have capital letters.
    return text[:1].title() + text[1:]


def try_localize_region_name_from_iso3166(code: str, locales: list[babel.Locale]) -> str | None:
    """
    Gets a region name specified as an ISO3166 alpha2 or alpha3 code,
    localized in the first acceptable locale provided.
    """
    # The Unicode CLDR uses alpha2 codes as keys (all alpha3 codes have a corresponding alpha2 code)
    code = get_region_code_iso3166_alpha3_to_alpha2().get(code, code)
    for locale in locales:
        region_name: str | None = locale.territories.get(code, None)
        if region_name is not None:
            return region_name
    return None


def localize_date(
    value: date,
    locale: babel.Locale,
    *,
    abbrev: bool = False,
    with_year: bool = True,
    with_day_of_week: bool = False,
    standalone: bool = False,
) -> str:
    """
    Formats a time- and timezone-agnostic date for the given locale.

    Args:
        standalone: The result can be capitalized as a sentence on its own.
    """
    pattern = _get_cldr_date_pattern(locale, abbrev=abbrev, with_year=with_year, with_day_of_week=with_day_of_week)
    result = parse_pattern(pattern).apply(value, locale)
    return _capitalize_first_letter(result) if standalone else result


def localize_time(value: time, locale: babel.Locale, *, with_seconds: bool = False) -> str:
    """Formats a date- and timezone-agnostic time for the given locale."""
    pattern = _get_cldr_time_pattern(locale, with_seconds=with_seconds)
    return parse_pattern(pattern).apply(value, locale)


def localize_datetime(
    value: datetime,
    locale: babel.Locale,
    *,
    abbrev: bool = False,
    with_year: bool = True,
    with_day_of_week: bool = False,
    with_seconds: bool = False,
    standalone: bool = False,
) -> str:
    """
    Formats a date and time for the given locale.

    Args:
        standalone: The result can be capitalized as a sentence on its own.
    """
    # A timezone-unaware datetime is almost certainly a bug, so we don't support it.
    assert value.tzinfo is not None, "Cannot localize a timezone-unaware datetime."

    pattern = _combine_cldr_date_time_patterns(
        locale,
        _get_cldr_date_pattern(locale, abbrev=abbrev, with_year=with_year, with_day_of_week=with_day_of_week),
        _get_cldr_time_pattern(locale, with_seconds=with_seconds),
    )
    result = parse_pattern(pattern).apply(value, locale)
    return _capitalize_first_letter(result) if standalone else result


def localize_datetime_range(
    start: datetime,
    end: datetime,
    locale: babel.Locale,
    *,
    abbrev: bool = False,
    with_year: bool = True,
    with_day_of_week: bool = False,
    standalone: bool = False,
) -> str:
    """
    Formats a range of date-times for the given locale, e.g. "January 2, 2000, 2:05 – 3:30 PM".

    Args:
        standalone: The result can be capitalized as a sentence on its own.
    """
    assert start.tzinfo is not None and end.tzinfo is not None, "Cannot localize a timezone-unaware datetime."
    assert start.tzinfo == end.tzinfo, "Cannot localize a datetime range with different timezones."

    if start.date() == end.date():
        # Same date: Per CLDR, format the date once, followed by the time range (e.g. "2:05 – 3:30 PM"),
        # combined using the regular date-time pattern.
        time_range = _format_cldr_time_interval(start.time(), end.time(), _get_cldr_time_skeleton(locale), locale)

        pattern = _combine_cldr_date_time_patterns(
            locale,
            _get_cldr_date_pattern(locale, abbrev=abbrev, with_year=with_year, with_day_of_week=with_day_of_week),
            # The time range is already formatted so escape it to avoid interpreting as a pattern
            _escape_cldr_pattern(time_range),
        )
        result = parse_pattern(pattern).apply(start, locale)
    else:
        # Different dates: Per CLDR, format both full datetimes and join using the interval format.
        start_str, end_str = (
            localize_datetime(value, locale, abbrev=abbrev, with_year=with_year, with_day_of_week=with_day_of_week)
            for value in (start, end)
        )
        # "None" is the fallback internal format for datetime ranges.
        fallback_format = cast(str, locale.interval_formats.get(None, "{0} – {1}"))
        result = fallback_format.replace("{0}", start_str).replace("{1}", end_str)

    return _capitalize_first_letter(result) if standalone else result


# Workaround for https://github.com/python-babel/babel/issues/1574,
# where Babel's format_interval fails for zh_Hant's use of flexible day periods 'B' in time formats.
def _format_cldr_time_interval(start: time, end: time, skeleton: str, locale: babel.Locale) -> str:
    """
    Formats a time range using the CLDR interval format for the given time skeleton (e.g. "2:05 – 3:30 PM").
    """
    interval_patterns = locale.interval_formats[skeleton]

    # Per CLDR, use the interval pattern for the largest field that differs between start and end.
    for field in ("a", "B", "h", "H", "m"):
        if field in interval_patterns and _extract_cldr_time_field(start, field, locale) != _extract_cldr_time_field(
            end, field, locale
        ):
            start_pattern, end_pattern = interval_patterns[field]
            return parse_pattern(start_pattern).apply(start, locale) + parse_pattern(end_pattern).apply(end, locale)

    # No visible difference: format as a single time.
    return parse_pattern(locale.datetime_skeletons[skeleton].pattern).apply(start, locale)


# Workaround for https://github.com/python-babel/babel/issues/1574,
# where DateTimeFormat.extract() doesn't support 'B'.
def _extract_cldr_time_field(value: time, field: str, locale: babel.Locale) -> int | str:
    match field:
        case "a":
            return value.hour >= 12
        case "B":
            # This is the missing bit in Babel 2.18.0
            return get_period_id(value, locale=locale)
        case "h" | "H":
            return value.hour
        case "m":
            return value.minute
        case _:
            raise ValueError(f"Unsupported time field {field!r}")


def _escape_cldr_pattern(text: str) -> str:
    # In CLDR datetime patterns, literal text is enclosed in single quotes, which are themselves escaped by doubling.
    return "'" + text.replace("'", "''") + "'"


def _get_cldr_date_pattern(
    locale: babel.Locale, *, abbrev: bool = False, with_year: bool = True, with_day_of_week: bool = False
) -> str:
    # First build a Unicode CLDR datetime pattern skeleton, which is locale and order-agnostic,
    # and only indicates the components we're interested in formatting.
    # This is similar to Intl.DateTimeFormat in Javascript.
    # See https://cldr.unicode.org/translation/date-time/date-time-symbols.
    requested_skeleton = ""

    if with_year:
        requested_skeleton += "y"
    requested_skeleton += "MMM" if abbrev else "MMMM"
    requested_skeleton += "d"
    if with_day_of_week:
        requested_skeleton += "EEE" if abbrev else "EEEE"

    # Next, match that skeleton to a similar locale-supported skeleton,
    # which allows us to lower it to a datetime pattern (locale and order-specific).
    matched_skeleton = match_skeleton(requested_skeleton, options=locale.datetime_skeletons)
    if not matched_skeleton:
        raise ValueError(f"Locale {locale.english_name} has no matching datetime skeleton for '{requested_skeleton}'")

    pattern: str = locale.datetime_skeletons[matched_skeleton].pattern

    # By CLDR rules, skeleton matching might return a pattern with abbreviations where
    # we asked for non-abbreviated forms, in which case we can update the returned pattern.
    if not abbrev:
        # Abbreviated to non-abbreviated month (MMM = abbreviated)
        pattern = re.sub(r"(?<!M)MMM(?!M)", "MMMM", pattern)
        if with_day_of_week:
            # Abbreviated to non-abbreviated day of week (E = EEE = abbreviated)
            pattern = re.sub(r"(?<!E)E{1,3}(?!E)", "EEEE", pattern)

    return pattern


def _get_cldr_time_pattern(locale: babel.Locale, *, with_seconds: bool = False) -> str:
    matched_skeleton = _get_cldr_time_skeleton(locale, with_seconds=with_seconds)
    return cast(str, locale.datetime_skeletons[matched_skeleton].pattern)  # "pattern" is Any-typed


def _get_cldr_time_skeleton(locale: babel.Locale, *, with_seconds: bool = False) -> str:
    # Use a reference format pattern to figure out if it's using 24h clock
    reference_time_pattern: str = locale.time_formats["medium"].pattern

    # Remove literals like 'of'
    reference_time_pattern = re.sub("'[^']*'", "", reference_time_pattern)

    # Extract only the hours, minutes and am/pm patterns.
    requested_skeleton = re.sub("[^hHkKma]+", "", reference_time_pattern)
    if with_seconds:
        requested_skeleton += "ss"

    # Next, match that skeleton to a similar locale-supported skeleton,
    # which allows us to lower it to a datetime pattern (locale and order-specific).
    matched_skeleton = match_skeleton(requested_skeleton, options=locale.datetime_skeletons)
    if not matched_skeleton:
        raise ValueError(f"Locale {locale.english_name} has no matching datetime skeleton for '{requested_skeleton}'")

    return matched_skeleton


def _combine_cldr_date_time_patterns(locale: babel.Locale, date_pattern: str, time_pattern: str) -> str:
    # get_datetime_format's return value is statically mistyped
    combining_format = cast(str, get_datetime_format(locale=locale))

    # CLDR defines {0} to be the time and {1} to be the date
    return combining_format.replace("{1}", date_pattern).replace("{0}", time_pattern)


def localize_currency(
    amount: int | Decimal, currency_iso4217: str, locale: babel.Locale, *, keep_trailing_zeros: bool = False
) -> str:
    """
    Formats a monetary amount with its currency for the given locale,
    bare symbols like "$" are only used if unambiguous from the locale (e.g. USD in en-US).
    Whole amounts are formatted without decimals ("$25") unless keep_trailing_zeros is set.
    """
    if isinstance(amount, int):
        amount = Decimal(amount)

    pattern = _get_currency_number_format(currency_iso4217, locale)
    if amount == amount.to_integral_value() and not keep_trailing_zeros:
        # Tweak the format to remove decimal places
        pattern.frac_prec = (0, 0)
        return format_currency(amount, currency_iso4217, format=pattern, locale=locale, currency_digits=False)

    return format_currency(amount, currency_iso4217, format=pattern, locale=locale)


def _get_currency_number_format(currency_iso4217: str, locale: babel.Locale) -> NumberPattern:
    """
    Gets the number format for a currency amount in the given locale,
    such that the currency is unambiguous in the given locale.
    """
    pattern_str = locale.currency_formats["standard"].pattern
    symbol = locale.currency_symbols.get(currency_iso4217, "")
    symbol_is_unambiguous = (
        any(c.isalpha() for c in symbol)  # No explicit currency letters
        or symbol == "€"  # Only EUR uses "€"
        or (currency_iso4217 == "USD" and locale.territory == "US")
    )
    if not symbol_is_unambiguous:
        # Promote "¤" in the pattern (symbol) to "¤¤" (ISO 4217 code) to avoid ambiguity.
        # When promoting, CLDR rules say to separate the code from adjacent digits with a no-break space.
        pattern_str = re.sub(r"¤+", "¤¤", pattern_str)
        pattern_str = re.sub(r"¤¤(?=[#0])", "¤¤\xa0", pattern_str)  # symbol then digits
        pattern_str = re.sub(r"(?<=[#0])¤¤", "\xa0¤¤", pattern_str)  # digits then symbol
    return parse_number_pattern(pattern_str)


def localize_timezone(timezone: tzinfo, locales: list[babel.Locale], *, short: bool = False) -> str:
    # From the implementation, get_timezone_name has no failure condition for unsupported locales,
    # so just used the preferred locale.
    return get_timezone_name(timezone, width="short" if short else "long", locale=locales[0])


def format_phone_number(value: str) -> str:
    """Formats a phone number from E.164 format to the international format."""
    return phonenumbers.format_number(phonenumbers.parse(value), phonenumbers.PhoneNumberFormat.INTERNATIONAL)
