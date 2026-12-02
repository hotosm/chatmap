from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy.dialects import postgresql

from results.error import StoreUnavailable
from store.survey_responses_store import SurveyResponsesStore

# Stored as {question_id: {question, answer}}; the map only wants question/answer.
_ROW_ANSWERS = {
    "q-1": {"question": "Smoothness", "answer": "intermediate"},
    "q-2": {"question": "Comments", "answer": "water leaks"},
}


def _db_returning(rows):
    db = MagicMock()
    db.execute.return_value.all.return_value = rows
    return db


def _db_scalar(value):
    db = MagicMock()
    db.execute.return_value.scalar_one_or_none.return_value = value
    return db


def _patch_scope(db):
    scope = MagicMock()
    scope.return_value.__enter__.return_value = db
    scope.return_value.__exit__.return_value = False
    return patch("store.survey_responses_store.session_scope", scope)


async def test_returns_nothing_without_point_ids():
    with patch("store.survey_responses_store.session_scope") as session_scope:
        result = await SurveyResponsesStore.responses_for_points("map-1", [])

    assert result == {}
    session_scope.assert_not_called()


async def test_keys_answers_by_point_id_dropping_question_id():
    db = _db_returning([("p-1", _ROW_ANSWERS)])

    with _patch_scope(db):
        result = await SurveyResponsesStore.responses_for_points("map-1", ["p-1", "p-2"])

    assert result == {
        "p-1": [
            {"question": "Smoothness", "answer": "intermediate"},
            {"question": "Comments", "answer": "water leaks"},
        ]
    }


async def test_points_without_responses_are_absent():
    db = _db_returning([("p-1", _ROW_ANSWERS)])

    with _patch_scope(db):
        result = await SurveyResponsesStore.responses_for_points("map-1", ["p-1", "p-2"])

    assert "p-2" not in result


async def test_a_row_with_empty_answers_maps_to_an_empty_list():
    db = _db_returning([("p-1", None)])

    with _patch_scope(db):
        result = await SurveyResponsesStore.responses_for_points("map-1", ["p-1"])

    assert result == {"p-1": []}


async def test_answered_question_ids_are_the_stored_keys():
    db = _db_scalar(_ROW_ANSWERS)

    with _patch_scope(db):
        result = await SurveyResponsesStore.answered_question_ids("map-1", "p-1")

    assert result == {"q-1", "q-2"}


async def test_no_row_means_no_answered_questions():
    db = _db_scalar(None)

    with _patch_scope(db):
        result = await SurveyResponsesStore.answered_question_ids("map-1", "p-1")

    assert result == set()


async def test_a_database_error_raises_store_unavailable():
    from sqlalchemy.exc import SQLAlchemyError

    db = MagicMock()
    db.execute.side_effect = SQLAlchemyError("boom")

    with _patch_scope(db):
        with pytest.raises(StoreUnavailable):
            await SurveyResponsesStore.responses_for_points("map-1", ["p-1"])


# ---- the time an answer was given ----

def _stored_answers(db):
    return db.execute.call_args.args[0].compile(dialect=postgresql.dialect()).params["answers"]


async def test_an_answer_is_stored_with_the_utc_time_the_phone_gave():
    db = MagicMock()
    answered_at = datetime(2026, 11, 24, 12, 22, 5, tzinfo=timezone(timedelta(hours=-3)))

    with _patch_scope(db):
        await SurveyResponsesStore.add_response("map-1", "p-1", "q-1", "Smoothness", "intermediate", answered_at)

    assert _stored_answers(db) == {
        "q-1": {"question": "Smoothness", "answer": "intermediate", "answered_at": "2026-11-24T15:22:05+00:00"},
    }


async def test_an_answer_without_a_time_is_stored_as_before():
    db = MagicMock()

    with _patch_scope(db):
        await SurveyResponsesStore.add_response("map-1", "p-1", "q-1", "Smoothness", "intermediate")

    assert _stored_answers(db) == {"q-1": {"question": "Smoothness", "answer": "intermediate"}}


async def test_the_details_of_each_answer_are_returned_only_when_asked_for():
    rows = [("p-1", {
        "q-1": {"question": "Smoothness", "answer": "intermediate", "answered_at": "2026-11-24T15:22:05+00:00",
                "option_number": 2, "options": ["poor", "intermediate"]},
        "q-2": {"question": "Comments", "answer": "water leaks"},
    })]

    with _patch_scope(_db_returning(rows)):
        with_details = await SurveyResponsesStore.responses_for_points("map-1", ["p-1"], include_details=True)

    with _patch_scope(_db_returning(rows)):
        without_details = await SurveyResponsesStore.responses_for_points("map-1", ["p-1"])

    assert with_details == {"p-1": [
        {"question": "Smoothness", "answer": "intermediate", "answered_at": "2026-11-24T15:22:05+00:00",
         "option_number": 2, "options": ["poor", "intermediate"]},
        {"question": "Comments", "answer": "water leaks", "answered_at": None, "option_number": None,
         "options": None},
    ]}
    assert without_details == {"p-1": [
        {"question": "Smoothness", "answer": "intermediate"},
        {"question": "Comments", "answer": "water leaks"},
    ]}


async def test_the_number_of_the_chosen_option_is_stored_in_the_entry_of_the_question():
    db = MagicMock()

    with _patch_scope(db):
        await SurveyResponsesStore.add_response(
            "map-1", "p-1", "q-1", "Smoothness", "intermediate", None, 2,
        )

    assert _stored_answers(db) == {"q-1": {"question": "Smoothness", "answer": "intermediate", "option_number": 2}}


async def test_the_options_the_mapper_saw_are_stored_in_the_entry_of_the_question():
    db = MagicMock()

    with _patch_scope(db):
        await SurveyResponsesStore.add_response(
            "map-1", "p-1", "q-1", "Smoothness", "intermediate", None, 2, ["poor", "intermediate"],
        )

    assert _stored_answers(db) == {"q-1": {
        "question": "Smoothness", "answer": "intermediate", "option_number": 2, "options": ["poor", "intermediate"],
    }}


async def test_an_empty_list_of_options_is_not_stored():
    db = MagicMock()

    with _patch_scope(db):
        await SurveyResponsesStore.add_response("map-1", "p-1", "q-1", "Comments", "water leaks", None, None, [])

    assert _stored_answers(db) == {"q-1": {"question": "Comments", "answer": "water leaks"}}
