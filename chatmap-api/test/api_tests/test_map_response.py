import os
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

# main.py wires up hotosm_auth_fastapi at import time, which requires these to
# be set even though these tests never talk to Hanko.
os.environ.setdefault("HANKO_API_URL", "http://localhost:8002")
os.environ.setdefault("COOKIE_SECRET", "dev-secret-key-min-32-bytes-long!")

from main import map_response


def _point(point_id="p-1", file=None, place=False, name=None, contributor_id=None):
    return SimpleNamespace(
        id=point_id, message="a note", name=name, lat=1.0, lon=2.0, username="mapper",
        time=datetime(2026, 8, 21, 9, 48), file=file, removed=False, place=place, tags="", contributor_id=contributor_id,
    )


def _map(map_id="map-1"):
    return SimpleNamespace(
        id=map_id, sharing=SimpleNamespace(value="public"), name="A map",
        description=None, is_live=False,
    )


def _db_with_points(points):
    db = MagicMock()
    db.query.return_value.filter.return_value.all.return_value = points
    return db


async def test_each_feature_carries_its_own_survey_answers():
    db = _db_with_points([_point("p-1"), _point("p-2")])
    answers = {
        "p-1": [
            {"question": "Smoothness", "answer": "intermediate"},
            {"question": "Comments", "answer": "water leaks"},
        ]
    }

    with patch("main.SurveyResponsesStore.responses_for_points", AsyncMock(return_value=answers)) as fetch:
        result = await map_response(db, _map(), role="owner")

    fetch.assert_awaited_once_with(map_id="map-1", point_ids=["p-1", "p-2"])
    by_id = {feature["properties"]["id"]: feature["properties"]["survey"] for feature in result["features"]}
    assert by_id["p-1"] == answers["p-1"]


async def test_a_point_without_answers_gets_an_empty_survey():
    db = _db_with_points([_point("p-1")])

    with patch("main.SurveyResponsesStore.responses_for_points", AsyncMock(return_value={})):
        result = await map_response(db, _map(), role="owner")

    assert result["features"][0]["properties"]["survey"] == []


async def test_a_map_without_points_asks_for_no_survey_responses():
    db = _db_with_points([])

    with patch("main.SurveyResponsesStore.responses_for_points", AsyncMock(return_value={})) as fetch:
        result = await map_response(db, _map(), role="owner")

    fetch.assert_awaited_once_with(map_id="map-1", point_ids=[])
    assert result["features"] == []


async def test_each_feature_says_whether_it_is_a_place_of_the_map_and_the_answer_keeps_it():
    from schemas import FeatureCollection
    db = _db_with_points([_point("p-1", place=True), _point("p-2")])

    with patch("main.SurveyResponsesStore.responses_for_points", AsyncMock(return_value={})):
        result = await map_response(db, _map(), role="owner")

    answer = FeatureCollection(**result).model_dump()
    assert [feature["properties"]["place"] for feature in answer["features"]] == [True, False]


async def test_each_feature_says_its_name_and_whether_it_came_from_the_app():
    from schemas import FeatureCollection
    db = _db_with_points([_point("p-1", place=True, name="Puente Norte", contributor_id="c-1"), _point("p-2")])

    with patch("main.SurveyResponsesStore.responses_for_points", AsyncMock(return_value={})):
        result = await map_response(db, _map(), role="owner")

    answer = FeatureCollection(**result).model_dump()
    # A place named from a report of the app keeps what it said
    assert [(f["properties"]["name"], f["properties"]["from_app"], f["properties"]["message"])
            for f in answer["features"]] == [("Puente Norte", True, "a note"), (None, False, "a note")]
