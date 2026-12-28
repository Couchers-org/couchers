"""
Exposes backend APIs 1-to-1 as functions providing:

- Strongly typed parameters
- Encapsulation of protobuf encoding boilerplate, e.g. StringWrapper
- Neutral parameter defaults so tests only need to be explicit about relevant arguments
- Where it avoids boilerplate, convenience functionality such as moderation approval as part of object creation.

Backend API integration tests use these functions,
so they must map directly to corresponding backend APIs,
and avoid direct database manipulation or similar shortcuts.
"""

# Reexport submodules such that tests can import "api" and then use "api.events.create_event".
from . import account as account
from . import api as api
from . import blocking as blocking
from . import bugs as bugs
from . import communities as communities
from . import conversations as conversations
from . import discussions as discussions
from . import donations as donations
from . import events as events
from . import galleries as galleries
from . import gis as gis
from . import groups as groups
from . import notifications as notifications
from . import pages as pages
from . import postal_verification as postal_verification
from . import public as public
from . import references as references
from . import reporting as reporting
from . import resources as resources
from . import search as search
from . import threads as threads
