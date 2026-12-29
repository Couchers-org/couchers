import pytest

from couchers.i18n.phone import redact_phone_number


@pytest.mark.parametrize(
    "phone, visible_digits, expected",
    [
        ("+46701740605", 4, "+46 ** *** 06 05"),
        ("+12015550123", 4, "+1 ***-***-0123"),
        ("+46701740605", 0, "+46 ** *** ** **"),
        # Numbers with no more digits than visible_digits (e.g. 4-digit Tokelau mobiles) are shown in full
        ("+6907290", 4, "+690 7290"),
    ],
)
def test_redact_phone_number(phone: str, visible_digits: int, expected: str) -> None:
    assert redact_phone_number(phone, visible_digits=visible_digits) == expected
