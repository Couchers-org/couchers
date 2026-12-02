from contextlib import contextmanager
from typing import cast

import grpc

from couchers.proto import postal_verification_pb2, postal_verification_pb2_grpc
from couchers.servicers.postal_verification import PostalVerification
from tests.fixtures.sessions import FakeChannel


@contextmanager
def _postal_verification_session(token: str):
    channel = FakeChannel(token)
    postal_verification_pb2_grpc.add_PostalVerificationServicer_to_server(
        PostalVerification(), cast(grpc.Server, channel)
    )
    yield postal_verification_pb2_grpc.PostalVerificationStub(cast(grpc.Channel, channel))


def initiate_postal_verification(
    *,
    token: str,
    recipient_name: str = "test recipient_name",
    address_line_1: str = "test address_line_1",
    address_line_2: str | None = None,
    city: str = "test city",
    state: str | None = None,
    postal_code: str | None = None,
    country_code: str = "XX",
) -> postal_verification_pb2.InitiatePostalVerificationRes:
    with _postal_verification_session(token) as session:
        res: postal_verification_pb2.InitiatePostalVerificationRes = session.InitiatePostalVerification(
            postal_verification_pb2.InitiatePostalVerificationReq(
                address=postal_verification_pb2.PostalAddress(
                    recipient_name=recipient_name,
                    address_line_1=address_line_1,
                    address_line_2=address_line_2,
                    city=city,
                    state=state,
                    postal_code=postal_code,
                    country_code=country_code,
                )
            )
        )
    return res


def confirm_postal_address(*, token: str, postal_verification_attempt_id: int) -> None:
    with _postal_verification_session(token) as session:
        session.ConfirmPostalAddress(
            postal_verification_pb2.ConfirmPostalAddressReq(
                postal_verification_attempt_id=postal_verification_attempt_id
            )
        )


def get_postal_verification_status(*, token: str) -> postal_verification_pb2.GetPostalVerificationStatusRes:
    with _postal_verification_session(token) as session:
        res: postal_verification_pb2.GetPostalVerificationStatusRes = session.GetPostalVerificationStatus(
            postal_verification_pb2.GetPostalVerificationStatusReq()
        )
    return res


def verify_postal_code(*, token: str, code: str) -> postal_verification_pb2.VerifyPostalCodeRes:
    with _postal_verification_session(token) as session:
        res: postal_verification_pb2.VerifyPostalCodeRes = session.VerifyPostalCode(
            postal_verification_pb2.VerifyPostalCodeReq(code=code)
        )
    return res


def cancel_postal_verification(*, token: str, postal_verification_attempt_id: int) -> None:
    with _postal_verification_session(token) as session:
        session.CancelPostalVerification(
            postal_verification_pb2.CancelPostalVerificationReq(
                postal_verification_attempt_id=postal_verification_attempt_id
            )
        )


def list_postal_verification_attempts(*, token: str) -> postal_verification_pb2.ListPostalVerificationAttemptsRes:
    with _postal_verification_session(token) as session:
        res: postal_verification_pb2.ListPostalVerificationAttemptsRes = session.ListPostalVerificationAttempts(
            postal_verification_pb2.ListPostalVerificationAttemptsReq()
        )
    return res
