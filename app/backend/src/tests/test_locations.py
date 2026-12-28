import pytest
from sqlalchemy import select

from couchers.db import session_scope
from couchers.helpers.locations import short_city
from couchers.models import User
from tests.fixtures.db import generate_user


@pytest.mark.parametrize(
    ("city", "expected"),
    [
        # geocoder labels: city, region, country
        ("London, England, United Kingdom", "London"),
        ("Bondi, New South Wales, Australia", "Bondi"),
        ("Austin, TX, USA", "Austin"),
        ("Berlin, Deutschland", "Berlin"),
        ("Москва, Россия", "Москва"),
        # repeated parts
        ("New York, New York, United States", "New York"),
        ("Paris, Paris, Île-de-France, France", "Paris"),
        ("Brooklyn, New York, New York, United States", "Brooklyn"),
        # admin wrappers
        ("Greater London, England, United Kingdom", "London"),
        ("City of Edinburgh, Scotland, United Kingdom", "Edinburgh"),
        ("Stockholm Municipality, Stockholm County, Sweden", "Stockholm"),
        ("Kathmandu Metropolitan City, Bagmati Province, Nepal", "Kathmandu"),
        ("Special Capital Region of Jakarta, Indonesia", "Jakarta"),
        ("Special capital Region of Jakarta, Indonesia", "Jakarta"),
        ("Ciudad Autónoma de Buenos Aires, Argentina", "Buenos Aires"),
        # a region chosen on purpose stays
        ("Masovian Voivodeship, Polska", "Masovian Voivodeship"),
        # names that only look like wrappers
        ("Mexico City, Mexico", "Mexico City"),
        ("Salt Lake City, Utah, United States", "Salt Lake City"),
        ("Greater Sudbury, Ontario, Canada", "Greater Sudbury"),
        ("Orange County, California, United States", "Orange County"),
        ("City of", "City of"),
        # postcodes
        ("75011 Paris, France", "Paris"),
        ("Berlin 10115, Germany", "Berlin"),
        ("10115, Berlin, Germany", "Berlin"),
        ("02-950, Warszawa, Polska", "Warszawa"),
        ("Paris 11", "Paris 11"),
        ("99999", "99999"),
        # a single part, including a region or country
        ("Singapore", "Singapore"),
        ("Türkiye", "Türkiye"),
        ("New South Wales, Australia", "New South Wales"),
        # hand-typed
        ("Berlin / Hamburg, Germany", "Berlin / Hamburg"),
        ("near Lyon, France", "near Lyon"),
        # separators and whitespace
        ("東京都渋谷区", "東京都渋谷区"),
        ("台北市，台灣", "台北市"),
        ("  Lisbon ,  Portugal ", "Lisbon"),
        (", Lisbon, Portugal", "Lisbon"),
        ("", ""),
        ("  ", ""),
    ],
)
def test_short_city(city: str, expected: str) -> None:
    assert short_city(city) == expected


def test_user_short_city_follows_city(db) -> None:
    user, _ = generate_user(city="Greater London, England, United Kingdom")

    with session_scope() as session:
        db_user = session.execute(select(User).where(User.id == user.id)).scalar_one()
        assert db_user.short_city == "London"
        db_user.city = "75011 Paris, France"

    with session_scope() as session:
        assert session.execute(select(User.short_city).where(User.id == user.id)).scalar_one() == "Paris"
