from datetime import UTC, date, datetime, timedelta

# terms of service version
TOS_VERSION = 2

# community guidelines version
GUIDELINES_VERSION = 1

# When updating this, also update the "activeness_probe" notification strings in
# src/couchers/email/locales/en.json
LATEST_RELEASE_BLOG_URL = "https://couchers.org/blog/2026/10/15/version-1.4.0-release"

# Keep the frontend in sync at app/web/utils/validation.ts
EMAIL_REGEX = r"^[0-9a-z]([0-9a-z\-\_\+]|(\.[0-9a-z\-\_\+]))*@([0-9a-z\-]+\.)*[0-9a-z\-]+\.[a-z]{2,}$"

# Letters, diacritics, internal spaces, quotes, dashes, commas, dots, and's for names. See tests!
# The surrounding whitespace rule could be encoded using a lookbehind assertion,
# but the frontend counterpart would not be supported on older browsers (Safari < 16.4).
# Keep the frontend in sync at app/web/utils/validation.ts
VALID_NAME_CHARACTERS_REGEX = r"""^[\p{L}\p{M}\p{Zs}\p{Pi}\p{Pf}\p{Pd},.'"·・&/|]+$"""
VALID_NAME_NO_SURROUNDING_WHITESPACE_REGEX = r"^\P{Zs}(?:[\s\S]*\P{Zs})?$"
VALID_NAME_MIN_LENGTH = 2
VALID_NAME_MAX_LENGTH = 100

# Keep the frontend in sync at app/web/utils/validation.ts
VALID_USERNAME_REGEX = r"^[a-z][0-9a-z_]*[a-z0-9]$"

BANNED_USERNAME_PHRASES = [
    "admin",
    "bot",
    "safety",
    "security",
    "secure",
    "trust",
    "couchers",
    "help",
    "moderation",
    "moderator",
    "noreply",
    "official",
    "security",
    "staff",
    "support",
    "system",
    "team",
    "verify",
]

# expiry time for a verified phone number
PHONE_VERIFICATION_LIFETIME = timedelta(days=2 * 365)

# shortest period between phone verification code requests
PHONE_REVERIFICATION_INTERVAL = timedelta(days=2)

# the year recap counts activity from 1 January up to and including this date
YEAR_RECAP_END_DATE = date(2026, 12, 18)

# expiry time for an sms code
SMS_CODE_LIFETIME = timedelta(hours=24)

# max attempts to enter the sms code
SMS_CODE_ATTEMPTS = 3

# Postal verification constants
POSTAL_VERIFICATION_CODE_LENGTH = 6
# Reduced alphabet to avoid confusion (no I, O, 0, 1)
POSTAL_VERIFICATION_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
# Code valid for 90 days after postcard sent
POSTAL_VERIFICATION_CODE_LIFETIME = timedelta(days=90)
# Max wrong code attempts before lockout
POSTAL_VERIFICATION_MAX_ATTEMPTS = 5
# Wait this long after a postcard is sent before starting another
POSTAL_VERIFICATION_RATE_LIMIT = timedelta(days=30)

SIGNUP_EMAIL_TOKEN_VALIDITY = timedelta(hours=48)

DATETIME_MINUS_INFINITY = datetime(1, 1, 1, tzinfo=UTC)
DATETIME_INFINITY = datetime(9876, 12, 31, hour=23, minute=59, second=59, tzinfo=UTC)

# the api workers listen on API_BASE_PORT .. API_BASE_PORT + API_WORKER_COUNT - 1; must stay in sync with
# proxy/envoy.yaml and docker-compose.prod.yml
API_WORKER_COUNT = 4
API_BASE_PORT = 1761
MEDIA_PORT = 1753

# per API worker process; kept small since we parallelize across processes (API_WORKER_COUNT), not threads
SERVER_THREADS = 8

# SQLAlchemy pool size, per process; sized for the API workers as the larger consumer, see db.py
DB_POOL_SIZE = 2 * SERVER_THREADS + 4

# on SIGTERM, how long in-flight RPCs get to finish before a gRPC server stops
GRACEFUL_SHUTDOWN_TIMEOUT = 5

# on SIGTERM, how long the supervisor waits for child processes (e.g. a background worker finishing its current job)
# before killing them; must stay under the backend's stop_grace_period in docker-compose.prod.yml
SHUTDOWN_DEADLINE = 15

# how long the user has to undelete their account
UNDELETE_DAYS = 7

# expiry time for preferred language cookie
PREFERRED_LANGUAGE_COOKIE_EXPIRY = timedelta(days=3650)

# our goal response time
RESPONSE_TIME_EXPECTATION = timedelta(hours=96)
# decay per request in the decayed response counts
RESPONSE_COUNT_DECAY = 0.8
# window for the acceptance rate
ACCEPT_TIME_EXPECTATION = timedelta(hours=168)

# activeness probe settings
# wait about 11 months before sending one out
ACTIVENESS_PROBE_INACTIVITY_PERIOD = timedelta(days=333)
# times at which to send notifications after inactivity (cumulative since start of probe)
ACTIVENESS_PROBE_TIME_REMINDERS = [timedelta(days=0), timedelta(days=2, hours=8)]
# total time from initiation after which to expire the probe
ACTIVENESS_PROBE_EXPIRY_TIME = RESPONSE_TIME_EXPECTATION

# how long a message must go unseen before we email the user about it
MISSED_MESSAGES_DELAY = timedelta(minutes=5)
# ... unless we could reach them by push, in which case they've already been told about it once
MISSED_MESSAGES_DELAY_WITH_PUSH = timedelta(hours=24)
# messages older than this are never emailed about, which lets the job skip scanning all of history
MISSED_MESSAGES_LOOKBACK = timedelta(days=7)

HOST_REQUEST_MAX_REMINDERS = 1
HOST_REQUEST_REMINDER_INTERVAL = timedelta(days=2)

HOST_REQUEST_DUPLICATE_WINDOW_HOURS = 3

# counted from the end of the last day of the stay
TIME_TO_WRITE_REFERENCE = timedelta(days=14)

# Note: Javascript's string.length is in utf16 code units, Python's len(str) is in utf8 code units.
HOST_REQUEST_MIN_LENGTH_UTF16 = 250  # Must match frontend
PUBLIC_TRIP_DESCRIPTION_MIN_LENGTH_UTF16 = 150  # Traveller's trip description. Must match frontend
PUBLIC_TRIP_OFFER_MIN_LENGTH_UTF16 = 100  # Host's message offering to host a trip. Must match frontend

ANTIBOT_FREQ = timedelta(hours=48)

EVENT_REMINDER_TIMEDELTA = timedelta(hours=24)

# How far ahead (or how many occurrences, whichever is more)
# recurring events should have occurrences scheduled.
EVENT_RECURRENCE_SCHEDULE_WINDOW = timedelta(weeks=2)
EVENT_RECURRENCE_MIN_SCHEDULED_OCCURRENCES = 2
# How long after the first occurrence recurring events can keep having occurrences scheduled.
EVENT_RECURRENCE_MAX_DURATION = timedelta(days=183)  # ~6 months

COMMUNITIES_SEARCH_FUZZY_SIMILARITY_THRESHOLD = 0.35

UNKNOWN_ERROR_MESSAGE = "An unknown backend error occurred. Please consider filing a bug!"

# NOTE: these codes are on purpose not translatable
NONEXISTENT_API_CALL_ERROR_MESSAGE = "API call does not exist. Please refresh and try again."
MISSING_AUTH_LEVEL_ERROR_MESSAGE = "Internal authentication error."
COOKIES_AND_AUTH_HEADER_ERROR_MESSAGE = 'Both "cookie" and "authorization" in request'
CALL_CANCELLED_ERROR_MESSAGE = "Call cancelled."

# NOTE: the frontend uses these (and error codes) to distinguish between jailed and logged out
UNAUTHORIZED_ERROR_MESSAGE = "Unauthorized"
PERMISSION_DENIED_ERROR_MESSAGE = "Permission denied"

RATE_LIMIT_ERROR_MESSAGE = "Too many requests. Please slow down and try again shortly."

GHOST_USERNAME = "ghost"

# Photo gallery limits
GALLERY_MAX_PHOTOS_NOT_VERIFIED = 8
GALLERY_MAX_PHOTOS_VERIFIED = 16

COMPLETED_PROFILE_MINIMUM_CHAR_LENGTH = 150
COMPLETED_MY_HOME_MINIMUM_CHAR_LENGTH = 50

# How long a container must run uninterrupted before /status reports stable=true
STABLE_THRESHOLD_SECONDS = 5 * 60

# window length for the API rate limiter's fixed-window counters, in seconds
RATE_LIMIT_WINDOW_SECONDS = 60

MODERATION_AUTO_APPROVE_FLAG_PRIORITY = 1000
MODERATION_AUTO_APPROVE_DEADLINE_MAX_SECONDS = 48 * 3600

# Donation amounts, in USD. Keep the frontend in sync at app/web/features/donations/constants.ts
# we don't want to waste *all* of a donation on processing fees
DONATION_MIN_AMOUNT_USD = 2
# total donated over the last year that earns the patron badge
PATRON_MIN_AMOUNT_USD = 50

# notifications older than this are no longer pushed or emailed
NOTIFICATION_MAX_DELIVERY_AGE = timedelta(hours=48)
