import re

# Geocoder labels and hand-typed locations separate their parts with commas, CJK commas included.
_SEPARATORS = re.compile(r"\s*[,，、]\s*")

# A whole part that is only a postcode, e.g. "10115", "02-950", "160-0022", "75011-123".
_POSTCODE_PART = re.compile(r"^\d{2,6}(?:[- ]\d{3,4})?$")
# A postcode in front of or behind the place name, e.g. "75011 Paris" or "Berlin 10115".
_LEADING_POSTCODE = re.compile(r"^\d{4,6}\s+")
_TRAILING_POSTCODE = re.compile(r"\s+\d{4,6}$")

# Admin wrappers around the city's own name. Each one is safe to remove whatever the name is:
# "Greater" (Greater Sudbury is a city) and "County" (Orange County) are not.
_WRAPPER_PREFIXES = ("City of ",)
_WRAPPER_SUFFIXES = (" Metropolitan City", " Municipality")
# Admin areas that cover one city, keyed in lower case.
_KNOWN_WRAPPERS = {
    "autonomous city of buenos aires": "Buenos Aires",
    "ciudad autónoma de buenos aires": "Buenos Aires",
    "greater london": "London",
    "nairobi county": "Nairobi",
    "special capital region of jakarta": "Jakarta",
}


def _unwrap(part: str) -> str:
    if part.lower() in _KNOWN_WRAPPERS:
        return _KNOWN_WRAPPERS[part.lower()]
    for prefix in _WRAPPER_PREFIXES:
        if part.startswith(prefix) and len(part) > len(prefix):
            return part[len(prefix) :]
    for suffix in _WRAPPER_SUFFIXES:
        if part.endswith(suffix) and len(part) > len(suffix):
            return part[: -len(suffix)]
    return part


def _without_postcode(part: str) -> str:
    if _POSTCODE_PART.match(part):
        return ""
    return _TRAILING_POSTCODE.sub("", _LEADING_POSTCODE.sub("", part))


def short_city(city: str) -> str:
    """
    The place name to show where space is short: "London" for "London, England, United Kingdom".

    Uses the first part of `city`, without a postcode or admin wrapper. Text is only ever removed, and the whole
    of `city` is returned when nothing would be left. A stopgap until the location picker saves the geocoder's
    city name.

    For example:
        "Greater London, England, United Kingdom" -> "London"
        "Paris, Paris, Île-de-France, France" -> "Paris"
        "75011 Paris, France" -> "Paris"
        "Mexico City, Mexico" -> "Mexico City"
        "Orange County, California, United States" -> "Orange County"
        "Masovian Voivodeship, Polska" -> "Masovian Voivodeship" (a region they chose)
        "台北市，台灣" -> "台北市"
        "Singapore" -> "Singapore"
    """
    stripped = city.strip()
    for part in _SEPARATORS.split(stripped):
        name = _unwrap(_without_postcode(part.strip())).strip()
        if name:
            return name
    return stripped
