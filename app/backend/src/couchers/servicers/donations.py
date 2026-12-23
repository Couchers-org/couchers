import json
import logging
from typing import Any

import certifi
import grpc
import stripe
from google.protobuf import empty_pb2
from sqlalchemy import select
from sqlalchemy.orm import Session

from couchers import urls
from couchers.config import config
from couchers.constants import DONATION_MIN_AMOUNT_USD
from couchers.context import CouchersContext
from couchers.event_log import log_event
from couchers.helpers.badges import user_add_badge
from couchers.metrics import observe_revenue
from couchers.models import DonationInitiation, DonationType, Invoice, InvoiceType, User
from couchers.models.notifications import NotificationTopicAction
from couchers.notifications.notify import notify
from couchers.proto import donations_pb2, donations_pb2_grpc, notification_data_pb2, stripe_pb2_grpc
from couchers.proto.google.api import httpbody_pb2
from couchers.sentry import report_error
from couchers.slack import send_slack_message
from couchers.utils import not_none

logger = logging.getLogger(__name__)

# stripe-python ships its own CA bundle, which it rarely updates, so use certifi's like the rest of the backend
stripe.ca_bundle_path = certifi.where()


donationfrequency2sql = {
    donations_pb2.DONATION_FREQUENCY_UNSPECIFIED: None,
    donations_pb2.DONATION_FREQUENCY_ONE_TIME: DonationType.one_time,
    donations_pb2.DONATION_FREQUENCY_MONTHLY: DonationType.monthly,
    donations_pb2.DONATION_FREQUENCY_YEARLY: DonationType.yearly,
}

donation_type_slack_labels = {
    DonationType.one_time: "one-time",
    DonationType.monthly: "monthly",
    DonationType.yearly: "yearly",
}


def _create_stripe_customer(session: Session, user: User) -> None:
    # create a new stripe id for this user
    customer = stripe.Customer.create(
        email=user.email,
        # metadata allows us to store arbitrary metadata for ourselves
        metadata={"user_id": user.id},  # type: ignore[dict-item]
        api_key=config.STRIPE_API_KEY,
    )
    user.stripe_customer_id = customer.id
    # commit since we only ever want one stripe customer id per user, so if the rest of this api call fails, this will still be saved in the db
    session.commit()


class Donations(donations_pb2_grpc.DonationsServicer):
    def InitiateDonation(
        self, request: donations_pb2.InitiateDonationReq, context: CouchersContext, session: Session
    ) -> donations_pb2.InitiateDonationRes:
        if not context.get_boolean_value("donations_enabled", default=False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "donations_disabled")

        user = session.execute(select(User).where(User.id == context.user_id)).scalar_one()

        if request.amount < DONATION_MIN_AMOUNT_USD:
            context.abort_with_error_code(
                grpc.StatusCode.FAILED_PRECONDITION,
                "donation_too_small2",
                substitutions={
                    "min_amount_with_currency": context.localization.localize_currency(DONATION_MIN_AMOUNT_USD, "USD")
                },
            )

        donation_type = donationfrequency2sql.get(request.frequency)
        if not donation_type:
            context.abort_with_error_code(grpc.StatusCode.INVALID_ARGUMENT, "invalid_donation_frequency")

        if not user.stripe_customer_id:
            _create_stripe_customer(session, user)

        # reserve the id up front so Stripe can be given it, the row is only inserted once the checkout session exists
        donation_initiation_id = session.execute(select(DonationInitiation.next_id())).scalar_one()
        # Stripe copies PaymentIntent metadata onto its charges, and subscription metadata onto its invoices
        stripe_metadata = {"metadata": {"donation_initiation_id": str(donation_initiation_id)}}

        if donation_type == DonationType.one_time:
            mode = "payment"
            submit_type: str | None = "donate"
            payment_intent_data: dict[str, Any] | None = stripe_metadata
            subscription_data: dict[str, Any] | None = None
            item = {
                "price_data": {
                    "currency": "usd",
                    "unit_amount": request.amount * 100,  # input is in cents
                    "product_data": {
                        "name": "Couchers financial supporter (one-time)",
                        "images": ["https://couchers.org/img/share.jpg"],
                    },
                },
                "quantity": 1,
            }
        else:
            mode = "subscription"
            submit_type = None
            payment_intent_data = None
            subscription_data = stripe_metadata
            recurring_price_ids = {
                DonationType.monthly: config.STRIPE_RECURRING_PRODUCT_ID,
                DonationType.yearly: config.STRIPE_YEARLY_RECURRING_PRODUCT_ID,
            }
            item = {
                "price": recurring_price_ids[donation_type],
                "quantity": request.amount,
            }

        checkout_session = stripe.checkout.Session.create(
            client_reference_id=str(user.id),
            # Stripe actually allows None, but the signature says it's either a string or not passed.
            submit_type=submit_type,  # type: ignore[arg-type]
            customer=not_none(user.stripe_customer_id),
            success_url=urls.donation_success_url(),
            cancel_url=urls.donation_cancelled_url(),
            payment_method_types=["card"],
            mode=mode,
            line_items=[item],  # type: ignore[list-item]
            api_key=config.STRIPE_API_KEY,
            payment_intent_data=payment_intent_data,  # type: ignore[arg-type]
            subscription_data=subscription_data,  # type: ignore[arg-type]
        )

        session.add(
            DonationInitiation(
                id=donation_initiation_id,
                user_id=user.id,
                amount=request.amount,
                stripe_checkout_session_id=checkout_session.id,
                donation_type=donation_type,
                source=request.source if request.source else None,
            )
        )

        log_event(
            context,
            session,
            "donation.initiated",
            {
                "amount": request.amount,
                "frequency": donation_type.name,
                "source": request.source or None,
            },
        )

        return donations_pb2.InitiateDonationRes(
            stripe_checkout_session_id=checkout_session.id, stripe_checkout_url=checkout_session.url
        )

    def GetDonationPortalLink(
        self, request: empty_pb2.Empty, context: CouchersContext, session: Session
    ) -> donations_pb2.GetDonationPortalLinkRes:
        if not context.get_boolean_value("donations_enabled", default=False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "donations_disabled")

        user = session.execute(select(User).where(User.id == context.user_id)).scalar_one()

        if not user.stripe_customer_id:
            _create_stripe_customer(session, user)

        stripe_session = stripe.billing_portal.Session.create(
            customer=not_none(user.stripe_customer_id),
            return_url=urls.donation_url(),
            api_key=config.STRIPE_API_KEY,
        )

        return donations_pb2.GetDonationPortalLinkRes(stripe_portal_url=stripe_session.url)


class Stripe(stripe_pb2_grpc.StripeServicer):
    def Webhook(
        self, request: httpbody_pb2.HttpBody, context: CouchersContext, session: Session
    ) -> httpbody_pb2.HttpBody:
        # We're set up to receive the following webhook events (with explanations from stripe docs):
        # For both recurring and one-off donations, we get a `charge.succeeded` event and we then send the user an
        # invoice. There are other events too, but we don't handle them right now.
        event = stripe.Webhook.construct_event(
            payload=request.data,
            sig_header=context.get_header("stripe-signature"),
            secret=config.STRIPE_WEBHOOK_SECRET,
            api_key=config.STRIPE_API_KEY,
        )
        data = event["data"]
        event_type = event["type"]
        event_id = event["id"]
        data_object = data["object"]
        metadata = data_object["metadata"].to_dict() if "metadata" in data_object else {}

        # Get the type of webhook event sent - used to check the status of PaymentIntents.
        logger.info(f"Got signed Stripe webhook, {event_type=}, {event_id=}")

        if event_type == "charge.succeeded":
            if metadata.get("site_url") == config.MERCH_SHOP_URL:
                # merch shop. look up this email and give them the swagster badge
                customer_email = metadata.get("customer_email") or data_object["billing_details"]["email"]
                observe_revenue("merch", int(data_object["amount"]))
                amount = int(data_object["amount"]) // 100
                user = (
                    session.execute(
                        select(User).where(User.email == customer_email).where(User.deleted_at.is_(None))
                    ).scalar_one_or_none()
                    if customer_email
                    else None
                )
                if user:
                    user_add_badge(session, user.id, "swagster")
                    user_link = urls.user_link(username=user.username)
                    customer_info = f"<{user_link}|{user.name}>"
                else:
                    customer_info = customer_email or "unknown email"
                try:
                    send_slack_message(
                        config.SLACK_MERCH_CHANNEL,
                        f"Merch purchase: ${amount} from {customer_info}",
                    )
                except Exception as e:
                    report_error(e)
            elif session.execute(
                select(Invoice.id).where(Invoice.stripe_payment_intent_id == data_object["payment_intent"])
            ).scalar_one_or_none():
                # Stripe delivers webhooks at least once, so we may see the same charge again
                logger.info(f"Already recorded payment {data_object['payment_intent']}, ignoring duplicate {event_id=}")
            else:
                customer_id = data_object["customer"]
                user = session.execute(select(User).where(User.stripe_customer_id == customer_id)).scalar_one()
                # amount comes in cents
                observe_revenue("donation", int(data_object["amount"]))
                amount = int(data_object["amount"]) // 100
                receipt_url = data_object["receipt_url"]
                payment_intent_id = data_object["payment_intent"]

                # The charge for a subscription's first payment has no invoice on it, so look the invoice up from the
                # payment. Recurring donations go through Stripe invoices, one-time ones don't
                invoice_payments = stripe.InvoicePayment.list(
                    payment={"type": "payment_intent", "payment_intent": payment_intent_id},
                    expand=["data.invoice"],
                    api_key=config.STRIPE_API_KEY,
                )
                is_recurring = len(invoice_payments.data) > 0
                if is_recurring:
                    stripe_invoice = invoice_payments.data[0].invoice
                    assert isinstance(stripe_invoice, stripe.Invoice)
                    # subscription charges don't carry the subscription's metadata, but their invoice has a snapshot
                    subscription_details = stripe_invoice.parent.subscription_details if stripe_invoice.parent else None
                    subscription_metadata = subscription_details.metadata if subscription_details else None
                    initiation_metadata = subscription_metadata.to_dict() if subscription_metadata else {}
                else:
                    initiation_metadata = metadata
                donation_initiation = (
                    session.execute(
                        select(DonationInitiation).where(
                            DonationInitiation.id == int(initiation_metadata["donation_initiation_id"])
                        )
                    ).scalar_one()
                    if "donation_initiation_id" in initiation_metadata
                    else None
                )
                if donation_initiation:
                    invoice_donation_type: DonationType | None = donation_initiation.donation_type
                else:
                    # payments from before we tagged them with their initiation, e.g. older subscriptions renewing
                    invoice_donation_type = None if is_recurring else DonationType.one_time

                invoice = Invoice(
                    user_id=user.id,
                    amount=amount,
                    stripe_payment_intent_id=payment_intent_id,
                    stripe_receipt_url=receipt_url,
                    invoice_type=InvoiceType.on_platform,
                    donation_initiation_id=donation_initiation.id if donation_initiation else None,
                    donation_type=invoice_donation_type,
                )
                session.add(invoice)
                session.flush()
                user.last_donated = invoice.created

                notify(
                    session,
                    user_id=user.id,
                    topic_action=NotificationTopicAction.donation__received,
                    key="",
                    data=notification_data_pb2.DonationReceived(
                        amount=amount,
                        receipt_url=receipt_url,
                    ),
                )

                # untagged renewals of older subscriptions don't say whether they're monthly or yearly
                donation_type = (
                    donation_type_slack_labels[invoice_donation_type] if invoice_donation_type else "recurring"
                )
                user_link = urls.user_link(username=user.username)
                try:
                    send_slack_message(
                        config.SLACK_DONATIONS_CHANNEL,
                        f"Donation received: ${amount} ({donation_type}) from <{user_link}|{user.name}>",
                    )
                except Exception as e:
                    report_error(e)
        else:
            logger.info(f"Unhandled event from Stripe: {event_type}")

        return httpbody_pb2.HttpBody(
            content_type="application/json",
            # json.dumps escapes non-ascii characters
            data=json.dumps({"success": True}).encode("ascii"),
        )
