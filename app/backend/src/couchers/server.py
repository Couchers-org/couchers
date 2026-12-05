from concurrent import futures
from typing import Any

import grpc

from couchers.config import config
from couchers.constants import SERVER_THREADS
from couchers.db import _get_base_engine
from couchers.metrics import grpc_in_flight_gauge, start_worker_resource_sampler
from couchers.middleware.interceptors import (
    CouchersMiddlewareInterceptor,
    ErrorSanitizationInterceptor,
    OTelInterceptor,
)
from couchers.proto import (
    account_pb2_grpc,
    admin_pb2_grpc,
    api_pb2_grpc,
    auth_pb2_grpc,
    blocking_pb2_grpc,
    bugs_pb2_grpc,
    communities_pb2_grpc,
    conversations_pb2_grpc,
    discussions_pb2_grpc,
    donations_pb2_grpc,
    editor_pb2_grpc,
    events_pb2_grpc,
    galleries_pb2_grpc,
    gis_pb2_grpc,
    groups_pb2_grpc,
    iris_pb2_grpc,
    jail_pb2_grpc,
    media_pb2_grpc,
    moderation_pb2_grpc,
    notifications_pb2_grpc,
    pages_pb2_grpc,
    postal_verification_pb2_grpc,
    public_pb2_grpc,
    public_trips_pb2_grpc,
    references_pb2_grpc,
    reporting_pb2_grpc,
    requests_pb2_grpc,
    resources_pb2_grpc,
    screens_pb2_grpc,
    search_pb2_grpc,
    stripe_pb2_grpc,
    threads_pb2_grpc,
    year_recap_pb2_grpc,
)
from couchers.servicers.account import Account, Iris
from couchers.servicers.admin import Admin
from couchers.servicers.api import API
from couchers.servicers.auth import Auth
from couchers.servicers.blocking import Blocking
from couchers.servicers.bugs import Bugs
from couchers.servicers.communities import Communities
from couchers.servicers.conversations import Conversations
from couchers.servicers.discussions import Discussions
from couchers.servicers.donations import Donations, Stripe
from couchers.servicers.editor import Editor
from couchers.servicers.events import Events
from couchers.servicers.galleries import Galleries
from couchers.servicers.gis import GIS
from couchers.servicers.groups import Groups
from couchers.servicers.jail import Jail
from couchers.servicers.media import Media, get_media_auth_interceptor
from couchers.servicers.moderation import Moderation
from couchers.servicers.notifications import Notifications
from couchers.servicers.pages import Pages
from couchers.servicers.postal_verification import PostalVerification
from couchers.servicers.public import Public
from couchers.servicers.public_trips import PublicTrips
from couchers.servicers.references import References
from couchers.servicers.reporting import Reporting
from couchers.servicers.requests import Requests
from couchers.servicers.resources import Resources
from couchers.servicers.screens import Screens
from couchers.servicers.search import Search
from couchers.servicers.threads import Threads
from couchers.servicers.year_recap import Recap


class _InstrumentedThreadPoolExecutor(futures.ThreadPoolExecutor):
    # gRPC submits one task per RPC
    def submit(self, fn: Any, /, *args: Any, **kwargs: Any) -> futures.Future[Any]:
        grpc_in_flight_gauge.inc()
        future = super().submit(fn, *args, **kwargs)
        future.add_done_callback(lambda _: grpc_in_flight_gauge.dec())
        return future


def create_main_server(port: int, start_resource_sampler: bool = False) -> grpc.Server:
    executor = _InstrumentedThreadPoolExecutor(SERVER_THREADS)
    server = grpc.server(
        executor,
        interceptors=[
            ErrorSanitizationInterceptor(),
            OTelInterceptor(),
            CouchersMiddlewareInterceptor(),
        ],
    )
    if start_resource_sampler:
        start_worker_resource_sampler(executor, _get_base_engine())
    server.add_insecure_port(f"[::]:{port}")

    account_pb2_grpc.add_AccountServicer_to_server(Account(), server)
    admin_pb2_grpc.add_AdminServicer_to_server(Admin(), server)
    api_pb2_grpc.add_APIServicer_to_server(API(), server)
    moderation_pb2_grpc.add_ModerationServicer_to_server(Moderation(), server)
    auth_pb2_grpc.add_AuthServicer_to_server(Auth(), server)
    blocking_pb2_grpc.add_BlockingServicer_to_server(Blocking(), server)
    bugs_pb2_grpc.add_BugsServicer_to_server(Bugs(), server)
    communities_pb2_grpc.add_CommunitiesServicer_to_server(Communities(), server)
    conversations_pb2_grpc.add_ConversationsServicer_to_server(Conversations(), server)
    discussions_pb2_grpc.add_DiscussionsServicer_to_server(Discussions(), server)
    donations_pb2_grpc.add_DonationsServicer_to_server(Donations(), server)
    editor_pb2_grpc.add_EditorServicer_to_server(Editor(), server)
    events_pb2_grpc.add_EventsServicer_to_server(Events(), server)
    galleries_pb2_grpc.add_GalleriesServicer_to_server(Galleries(), server)
    gis_pb2_grpc.add_GISServicer_to_server(GIS(), server)
    groups_pb2_grpc.add_GroupsServicer_to_server(Groups(), server)
    iris_pb2_grpc.add_IrisServicer_to_server(Iris(), server)
    jail_pb2_grpc.add_JailServicer_to_server(Jail(), server)
    notifications_pb2_grpc.add_NotificationsServicer_to_server(Notifications(), server)
    pages_pb2_grpc.add_PagesServicer_to_server(Pages(), server)
    postal_verification_pb2_grpc.add_PostalVerificationServicer_to_server(PostalVerification(), server)
    public_pb2_grpc.add_PublicServicer_to_server(Public(), server)
    public_trips_pb2_grpc.add_PublicTripsServicer_to_server(PublicTrips(), server)
    references_pb2_grpc.add_ReferencesServicer_to_server(References(), server)
    reporting_pb2_grpc.add_ReportingServicer_to_server(Reporting(), server)
    requests_pb2_grpc.add_RequestsServicer_to_server(Requests(), server)
    resources_pb2_grpc.add_ResourcesServicer_to_server(Resources(), server)
    screens_pb2_grpc.add_ScreensServicer_to_server(Screens(), server)
    search_pb2_grpc.add_SearchServicer_to_server(Search(), server)
    stripe_pb2_grpc.add_StripeServicer_to_server(Stripe(), server)
    threads_pb2_grpc.add_ThreadsServicer_to_server(Threads(), server)
    year_recap_pb2_grpc.add_RecapServicer_to_server(Recap(), server)
    return server


def create_media_server(port: int, threads: int = 8) -> grpc.Server:
    media_server = grpc.server(
        futures.ThreadPoolExecutor(threads),
        interceptors=[
            get_media_auth_interceptor(config.MEDIA_SERVER_BEARER_TOKEN),
        ],
    )
    media_server.add_insecure_port(f"[::]:{port}")
    media_pb2_grpc.add_MediaServicer_to_server(Media(), media_server)
    return media_server
