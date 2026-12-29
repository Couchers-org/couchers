import phonenumbers


def redact_phone_number(phone: str, *, visible_digits: int) -> str:
    """
    Formats a phone number from E.164 format to the international format, masking every digit except the country
    code and the last `visible_digits`, for example "+46701740605" -> "+46 ** *** 06 05" with `visible_digits=4`.
    """
    number = phonenumbers.parse(phone)
    country_code = f"+{number.country_code}"
    formatted = phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.INTERNATIONAL)
    national = formatted.removeprefix(country_code)
    digits_to_mask = sum(char.isdigit() for char in national) - visible_digits
    masked = []
    for char in national:
        if char.isdigit() and digits_to_mask > 0:
            masked.append("*")
            digits_to_mask -= 1
        else:
            masked.append(char)
    return country_code + "".join(masked)
