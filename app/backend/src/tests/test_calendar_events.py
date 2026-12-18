import re
from datetime import UTC, datetime, timedelta

import icalendar

from couchers.email.calendar_events import create_event_ics_calendar, create_host_request_ics_calendar
from couchers.i18n.context import LocalizationContext
from couchers.proto import events_pb2, messages_pb2, requests_pb2
from couchers.utils import Timestamp_from_datetime, today
from tests.fixtures.api import public_trips as public_trips_api
from tests.fixtures.api import requests as requests_api
from tests.fixtures.db import generate_user
from tests.fixtures.feature_flags import FeatureFlags
from tests.fixtures.misc import EmailCollector, Moderator
from tests.test_public_trips import _make_node


def test_host_request_ics_content():
    host_request = requests_pb2.HostRequest(
        host_request_id=42, from_date="2000-01-01", to_date="2000-01-02", hosting_city="New York"
    )

    ics: str = (
        create_host_request_ics_calendar(
            host_request, other_name="Bob", hosting=True, loc_context=LocalizationContext.en_utc()
        )
        .to_ical()
        .decode()
    )
    _assert_ics_matches_pattern(
        ics,
        """
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Couchers.org//Couchers//EN
BEGIN:VEVENT
SEQUENCE:***
DTSTAMP:***Z
DTSTART;VALUE=DATE:20000101
DTEND;VALUE=DATE:20000103
DESCRIPTION:***/42
LOCATION:New York
SUMMARY:Hosting Bob
UID:host_request.42@***
URL:***/42
END:VEVENT
METHOD:PUBLISH
END:VCALENDAR
    """,
    )


def test_host_request_cancelled_ics_content():
    host_request = requests_pb2.HostRequest(
        host_request_id=42,
        from_date="2000-01-01",
        to_date="2000-01-02",
        hosting_city="New York",
        status=messages_pb2.HostRequestStatus.HOST_REQUEST_STATUS_CANCELLED,
    )

    ics: str = (
        create_host_request_ics_calendar(
            host_request, other_name="Bob", hosting=True, loc_context=LocalizationContext.en_utc()
        )
        .to_ical()
        .decode()
    )
    _assert_ics_matches_pattern(
        ics,
        """
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Couchers.org//Couchers//EN
BEGIN:VEVENT
SEQUENCE:***
DTSTAMP:***Z
DTSTART;VALUE=DATE:20000101
DTEND;VALUE=DATE:20000103
DESCRIPTION:***/42
LOCATION:New York
STATUS:CANCELLED
SUMMARY:Cancelled: Hosting Bob
UID:host_request.42@***
URL:***/42
END:VEVENT
METHOD:PUBLISH
END:VCALENDAR
    """,
    )


def test_event_ics_content():
    event = events_pb2.Event(
        event_id=42,
        title="Event Title",
        slug="event-slug",
        content="Event description",
        created=Timestamp_from_datetime(datetime(2000, 1, 1, 0, 0, tzinfo=UTC)),
        start_time=Timestamp_from_datetime(datetime(2000, 1, 2, 12, 0, tzinfo=UTC)),
        end_time=Timestamp_from_datetime(datetime(2000, 1, 3, 12, 0, tzinfo=UTC)),
        location=events_pb2.EventLocation(address="City, Country", lat=0.1, lng=0.1),
        timezone="Etc/GMT-1",  # Confusingly represents GMT+1, no DST
    )

    ics: str = create_event_ics_calendar(event, loc_context=LocalizationContext.en_utc()).to_ical().decode()
    _assert_ics_matches_pattern(
        ics,
        """
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Couchers.org//Couchers//EN
BEGIN:VTIMEZONE
TZID:Etc/GMT-1
COMMENT:***
BEGIN:STANDARD
DTSTART:19700101T000000
TZNAME:+01
TZOFFSETFROM:+0100
TZOFFSETTO:+0100
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:event.42@***
DTSTAMP:***Z
SEQUENCE:***
SUMMARY:Event Title
DESCRIPTION:Event description***/event/42/event-slug
DTSTART;TZID=Etc/GMT-1:20000102T130000
DTEND;TZID=Etc/GMT-1:20000103T130000
LAST-MODIFIED:20000101T000000Z
LOCATION:City\\, Country
GEO:0.1;0.1
URL:***/event/42/event-slug
END:VEVENT
METHOD:PUBLISH
END:VCALENDAR
    """,
    )


def _assert_ics_matches_pattern(actual: str, expected_pattern: str) -> None:
    """Assert that an ics file's content matches a pattern that includes "***" wildcards."""
    # Normalize whitespace
    actual = actual.replace("\r\n", "\n").strip()
    expected_pattern = expected_pattern.strip()

    # The ics library writes properties in an order that's hard to make sense of, and not important.
    # So approximate by sorting lines, and test them one at a time so we know which one fails.
    actual_lines = sorted(actual.splitlines())
    expected_pattern_lines = sorted(expected_pattern.splitlines())
    for actual_line, expected_pattern_line in zip(actual_lines, expected_pattern_lines, strict=True):
        # Convert the expected pattern from *** wildcards to a regex
        expected_line_regex = re.escape(expected_pattern_line).replace("\\*\\*\\*", ".*?")
        assert re.fullmatch(expected_line_regex, actual_line)


def test_host_request_attachments(db, email_collector: EmailCollector, moderator: Moderator):
    host, host_token = generate_user(complete_profile=True)
    surfer, surfer_token = generate_user(complete_profile=True)

    from_date = today() + timedelta(days=2)
    to_date = today() + timedelta(days=3)

    # Send the host request, no calendar attachment yet
    hr_id = requests_api.create_host_request(
        token=surfer_token, host_user_id=host.id, from_date=from_date, to_date=to_date, approve_by=moderator
    )

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert "request" in email.subject and surfer.name in email.subject
    assert not email.attachments

    # Host accepts, surfer gets a calendar attachment
    requests_api.respond_host_request(
        token=host_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    email = email_collector.pop_for_recipient(surfer.email, last=True)
    assert "accept" in email.subject and host.name in email.subject
    accepted_ics_event = _get_email_ics_attachment_calendar_event(email)
    assert not accepted_ics_event.get("status")
    assert accepted_ics_event.get("dtstart").dt == from_date
    assert accepted_ics_event.get("dtend").dt == (to_date + timedelta(days=1))
    assert accepted_ics_event.get("summary") == f"Surfing with {host.name}"
    assert accepted_ics_event.get("location") == host.city

    # Surfer confirms, host gets a calendar attachment
    requests_api.respond_host_request(
        token=surfer_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    )

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert "confirm" in email.subject and surfer.name in email.subject
    confirmed_ics_event = _get_email_ics_attachment_calendar_event(email)
    assert not confirmed_ics_event.get("status")
    assert confirmed_ics_event.get("summary") == f"Hosting {surfer.name}"

    # Surfer cancels, host gets a calendar attachment
    requests_api.respond_host_request(
        token=surfer_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_CANCELLED
    )

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert "cancel" in email.subject and surfer.name in email.subject
    cancelled_ics_event = _get_email_ics_attachment_calendar_event(email)
    # Ideally the sequence number are strictly ascending, but they are based on timestamps so in tests they could be equal.
    assert (_get_ics_event_sequence(cancelled_ics_event) or 0) >= (_get_ics_event_sequence(accepted_ics_event) or 0)
    assert cancelled_ics_event.get("status") == "CANCELLED"


def test_public_trip_invitation_attachments(db, email_collector: EmailCollector, moderator: Moderator):
    traveller, traveller_token = generate_user(complete_profile=True)
    host, host_token = generate_user(complete_profile=True)
    from_date = today() + timedelta(days=5)
    to_date = today() + timedelta(days=10)
    trip_id = public_trips_api.create_public_trip(
        token=traveller_token, community_id=_make_node(), from_date=from_date, to_date=to_date, approve_by=moderator
    ).trip_id

    hr_id = public_trips_api.offer_to_host(
        token=host_token,
        trip_id=trip_id,
        from_date=from_date,
        to_date=to_date,
        approve_by=moderator,
    )
    email = email_collector.pop_for_recipient(traveller.email, last=True)
    assert "invitation" in email.subject.lower()
    # Invitations are solicited by the public trip, so there's no quick decline option
    assert f"/messages/request/{hr_id}" in email.plain
    assert "quick decline" not in email.plain.lower()
    assert "quick decline" not in email.html.lower()

    # Traveller accepts, host gets a calendar attachment
    requests_api.respond_host_request(
        token=traveller_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    email = email_collector.pop_for_recipient(host.email, last=True)
    assert _get_email_ics_attachment_calendar_event(email).get("summary") == f"Hosting {traveller.name}"

    # Host confirms, traveller gets a calendar attachment
    requests_api.respond_host_request(
        token=host_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_CONFIRMED
    )

    email = email_collector.pop_for_recipient(traveller.email, last=True)
    assert _get_email_ics_attachment_calendar_event(email).get("summary") == f"Surfing with {host.name}"


def test_host_request_attachments_disabled(
    db, email_collector: EmailCollector, feature_flags: FeatureFlags, moderator: Moderator
):
    feature_flags.set("email_ics_attachments_enabled", False)

    host, host_token = generate_user(complete_profile=True)
    surfer, surfer_token = generate_user(complete_profile=True)

    hr_id = requests_api.create_host_request(token=surfer_token, host_user_id=host.id, approve_by=moderator)

    email_collector.pop_for_recipient(host.email, last=True)

    # Host accepts: normally the surfer would get a calendar attachment, but the flag is off
    requests_api.respond_host_request(
        token=host_token, host_request_id=hr_id, status=messages_pb2.HOST_REQUEST_STATUS_ACCEPTED
    )

    email = email_collector.pop_for_recipient(surfer.email, last=True)
    assert "accept" in email.subject and host.name in email.subject
    assert not email.attachments


def _get_email_ics_attachment_calendar_event(e) -> icalendar.Event:
    assert len(e.attachments or []) == 1
    ics_attachment = e.attachments[0]
    assert ics_attachment.content_type.startswith("text/calendar")
    ics_calendar = icalendar.Calendar.from_ical(ics_attachment.data.decode("utf-8"))
    assert f"method={ics_calendar.get('method')}" in ics_attachment.content_type
    events = list(ics_calendar.walk("VEVENT"))
    assert len(events) == 1
    event = events[0]
    assert isinstance(event, icalendar.Event)
    return event


def _get_ics_event_sequence(event: icalendar.Event) -> int | None:
    sequence = event.get("sequence")
    return int(sequence) if sequence is not None else None
