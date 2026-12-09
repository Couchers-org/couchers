import json

from google.protobuf import empty_pb2

from couchers.materialized_views import refresh_materialized_views, refresh_materialized_views_rapid
from tests.fixtures.api import gis as gis_api
from tests.fixtures.db import generate_user
from tests.test_communities import testing_communities  # noqa


class TestGIS:
    @staticmethod
    def test_GetUsers(testing_communities):
        _, token = generate_user()

        refresh_materialized_views_rapid(empty_pb2.Empty())

        http_body = gis_api.get_users(token=token)
        assert http_body.content_type == "application/json"
        data = json.loads(http_body.data)
        print(data)
        assert data["type"] == "FeatureCollection"
        assert len(data["features"]) > 1

    @staticmethod
    def test_GetClusteredUsers(testing_communities):
        _, token = generate_user()

        refresh_materialized_views(empty_pb2.Empty())

        http_body = gis_api.get_clustered_users(token=token)
        assert http_body.content_type == "application/json"
        data = json.loads(http_body.data)
        print(data)
        assert data["type"] == "FeatureCollection"
        assert len(data["features"]) > 1
