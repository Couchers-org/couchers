from collections.abc import Sequence
from dataclasses import FrozenInstanceError
from datetime import UTC, date, datetime, time, tzinfo
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import babel
from google.protobuf.timestamp_pb2 import Timestamp

from couchers.i18n.i18next import I18Next, SubstitutionDict
from couchers.i18n.locales import (
    DEFAULT_LOCALE,
    get_babel_locale,
    get_locale_chain,
    get_main_i18next,
    to_supported_locale,
)
from couchers.i18n.localize import (
    localize_currency,
    localize_date,
    localize_datetime,
    localize_datetime_range,
    localize_list,
    localize_time,
    localize_timezone,
)
from couchers.models.users import User
from couchers.utils import to_timezone


class LocalizationContext:
    """
    Specifies regional settings used for localization of strings and date/times.
    Future settings like 12/24h or format preferences would go here as well.
    Only represents locale we support on the backend.
    """

    # The locales to be used from most to least preferred, for example: pt-BR, pt, en.
    locale_list: list[str]

    # Babel objects for the locales in locale_list.
    # In some cases we might remap locales.
    # For example "en" could use the "en-001" babel locale for international date formats.
    babel_locale_list: list[babel.Locale]

    # The timezone to use when formatting date-times and instants.
    timezone: tzinfo

    def __init__(self, locale: str, timezone: tzinfo) -> None:
        locale = to_supported_locale(locale)

        self.locale_list = get_locale_chain(locale)
        self.babel_locale_list = list(map(get_babel_locale, self.locale_list))
        self.timezone = timezone

    def __setattr__(self, name: str, value: Any) -> None:
        # Freeze after initialization. We can't use @dataclass(frozen=True) because then
        # we need the default initializer and some of our fields shouldn't be parameters.
        if hasattr(self, "timezone"):
            raise FrozenInstanceError(f"Cannot modify attribute {name}.")
        return object.__setattr__(self, name, value)

    @property
    def preferred_locale(self) -> str:
        return self.locale_list[0]

    @property
    def preferred_babel_locale(self) -> babel.Locale:
        return self.babel_locale_list[0]

    @property
    def localized_timezone(self) -> str:
        return localize_timezone(self.timezone, self.babel_locale_list)

    def localize_string(
        self, key: str, *, i18next: I18Next | None = None, substitutions: SubstitutionDict | None = None
    ) -> str:
        i18next = i18next or get_main_i18next()
        return i18next.localize(key, self.locale_list, substitutions=substitutions)

    def localize_list(self, items: Sequence[str]) -> str:
        return localize_list(items, self.babel_locale_list)

    def localize_currency(
        self, amount: int | Decimal, currency_iso4217: str, *, keep_trailing_zeros: bool = False
    ) -> str:
        return localize_currency(
            amount, currency_iso4217, self.preferred_babel_locale, keep_trailing_zeros=keep_trailing_zeros
        )

    def localize_date(
        self,
        value: date | datetime,
        *,
        abbrev: bool = False,
        with_year: bool = True,
        with_day_of_week: bool = False,
        standalone: bool = False,
    ) -> str:
        if isinstance(value, datetime):
            value = to_timezone(value, self.timezone).date()
        return localize_date(
            value,
            self.preferred_babel_locale,
            abbrev=abbrev,
            with_year=with_year,
            with_day_of_week=with_day_of_week,
            standalone=standalone,
        )

    def localize_date_from_iso(
        self,
        value: str,
        *,
        abbrev: bool = False,
        with_year: bool = True,
        with_day_of_week: bool = False,
        standalone: bool = False,
    ) -> str:
        return self.localize_date(
            date.fromisoformat(value),
            abbrev=abbrev,
            with_year=with_year,
            with_day_of_week=with_day_of_week,
            standalone=standalone,
        )

    def localize_datetime(
        self,
        value: datetime | Timestamp,
        *,
        display_timezone: tzinfo | None = None,
        abbrev: bool = False,
        with_year: bool = True,
        with_day_of_week: bool = False,
        with_seconds: bool = False,
        standalone: bool = False,
    ) -> str:
        """
        Formats a date and time according to this localization context.

        Params:
          value: An instant in time to be formatted in date and time components.
                 datetimes should be timezone-aware so they represent an unambiguous instant,
                 but their timezones are irrelevant for formatting.
          display_timezone: The timezone to use when formatting the datetime.
                            Defaults to the value from this localization context.
          standalone: The result can be capitalized as a sentence on its own.
        """
        return localize_datetime(
            # By default we display the datetime in the user's timezone.
            # The "timezone" parameter overrides this behavior.
            to_timezone(value, display_timezone or self.timezone),
            self.preferred_babel_locale,
            abbrev=abbrev,
            with_year=with_year,
            with_day_of_week=with_day_of_week,
            with_seconds=with_seconds,
            standalone=standalone,
        )

    def localize_datetime_range(
        self,
        start: datetime | Timestamp,
        end: datetime | Timestamp,
        *,
        display_timezone: tzinfo | None = None,
        abbrev: bool = False,
        with_year: bool = True,
        with_day_of_week: bool = False,
        standalone: bool = False,
    ) -> str:
        """
        Formats a range of date-times according to this localization context, e.g. "January 2, 2000, 2:05 – 3:30 PM".
        See localize_datetime for the meaning of the parameters.
        """
        display_timezone = display_timezone or self.timezone
        return localize_datetime_range(
            to_timezone(start, display_timezone),
            to_timezone(end, display_timezone),
            self.preferred_babel_locale,
            abbrev=abbrev,
            with_year=with_year,
            with_day_of_week=with_day_of_week,
            standalone=standalone,
        )

    def localize_time(self, value: datetime | time, *, with_seconds: bool = False) -> str:
        if isinstance(value, datetime):
            value = to_timezone(value, self.timezone).time()
        return localize_time(value, self.preferred_babel_locale, with_seconds=with_seconds)

    @staticmethod
    def en_utc() -> LocalizationContext:
        return LocalizationContext(locale="en", timezone=UTC)

    @staticmethod
    def from_user(user: User) -> LocalizationContext:
        return LocalizationContext(
            locale=user.ui_language_preference or DEFAULT_LOCALE,
            timezone=ZoneInfo(user.timezone) if user.timezone else UTC,
        )
