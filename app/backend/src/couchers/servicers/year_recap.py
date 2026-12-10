import grpc
from google.protobuf import empty_pb2
from sqlalchemy.orm import Session

from couchers.context import CouchersContext
from couchers.helpers.year_recap import recap_year, saved_recap, without_excluded_places
from couchers.proto import year_recap_pb2, year_recap_pb2_grpc


class Recap(year_recap_pb2_grpc.RecapServicer):
    def GetYearRecap(
        self, request: empty_pb2.Empty, context: CouchersContext, session: Session
    ) -> year_recap_pb2.YearRecap:
        if not context.get_boolean_value("couchers_year_recap_enabled", False):
            context.abort_with_error_code(grpc.StatusCode.UNAVAILABLE, "year_recap_disabled")
        recap = saved_recap(session, context.user_id, recap_year())
        if recap is None:
            context.abort_with_error_code(grpc.StatusCode.NOT_FOUND, "year_recap_not_found")
        return without_excluded_places(session, context, recap)
