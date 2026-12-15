from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from hotosm_auth_fastapi import get_current_user_optional
from pydantic import ValidationError

from api.v2 import router as v2_router
from api.v2.errors import ApiError, api_error_response
from api.v2.routes.survey import add_survey_answer, delete_survey_answers
from api.v2.schemas.survey import SurveyAnswerRequest
from results.error import NotAuthorized, StoreUnavailable, SurveyClosed
from store.credentials import Credentials

_SECRET = "A" * 43
_AS_CONTRIBUTOR = Credentials(contributor_secret=_SECRET)
_BODY = {"question_id": "q-1", "question": "Condition of the place?", "answer": "Good"}
_ANSWERED_AT = datetime(2026, 11, 24, 12, 22, 5, tzinfo=timezone(timedelta(hours=-3)))


def _patch_store(**kwargs):
    return patch("api.v2.routes.survey.SurveyAnswerStore.answer", AsyncMock(**kwargs))


def _patch_delete(**kwargs):
    return patch("api.v2.routes.survey.SurveyAnswerStore.delete_answers", AsyncMock(**kwargs))


def _client(user=None):
    app = FastAPI()
    app.include_router(v2_router)
    # As main.py does, so the errors carry their code as they do in the running API
    app.add_exception_handler(ApiError, api_error_response)
    app.dependency_overrides[get_current_user_optional] = lambda: user
    return TestClient(app)


# ---- POST /v2/points/{point_id}/survey-answers ----

async def test_add_passes_the_answer_to_the_store_and_returns_it():
    with _patch_store() as store:
        result = await add_survey_answer(
            point_id="p-1", request=SurveyAnswerRequest(**_BODY), credentials=_AS_CONTRIBUTOR,
        )

    store.assert_awaited_once_with("p-1", _AS_CONTRIBUTOR, "q-1", "Condition of the place?", "Good", None, None, None)
    assert result.model_dump() == {
        "point_id": "p-1", **_BODY, "answered_at": None, "option_number": None, "options": None,
    }


async def test_add_passes_the_time_the_phone_answered_to_the_store_and_returns_it():
    with _patch_store() as store:
        result = await add_survey_answer(
            point_id="p-1", request=SurveyAnswerRequest(**_BODY, answered_at=_ANSWERED_AT),
            credentials=_AS_CONTRIBUTOR,
        )

    store.assert_awaited_once_with(
        "p-1", _AS_CONTRIBUTOR, "q-1", "Condition of the place?", "Good", _ANSWERED_AT, None, None,
    )
    assert result.answered_at == _ANSWERED_AT


async def test_add_passes_the_number_of_the_chosen_option_to_the_store_and_returns_it():
    with _patch_store() as store:
        result = await add_survey_answer(
            point_id="p-1", request=SurveyAnswerRequest(**_BODY, option_number=2), credentials=_AS_CONTRIBUTOR,
        )

    store.assert_awaited_once_with("p-1", _AS_CONTRIBUTOR, "q-1", "Condition of the place?", "Good", None, 2, None)
    assert result.option_number == 2


async def test_add_passes_the_options_the_mapper_saw_to_the_store_and_returns_them():
    options = ["Good", "Fair", "Bad"]

    with _patch_store() as store:
        result = await add_survey_answer(
            point_id="p-1", request=SurveyAnswerRequest(**_BODY, option_number=1, options=options),
            credentials=_AS_CONTRIBUTOR,
        )

    store.assert_awaited_once_with("p-1", _AS_CONTRIBUTOR, "q-1", "Condition of the place?", "Good", None, 1, options)
    assert result.options == options


@pytest.mark.parametrize("error, status_code", [
    (NotAuthorized(), 403),
    (SurveyClosed(), 409),
    (StoreUnavailable(), 503),
])
async def test_add_maps_store_errors_to_http(error, status_code):
    with _patch_store(side_effect=error):
        with pytest.raises(HTTPException) as raised:
            await add_survey_answer(
                point_id="p-1", request=SurveyAnswerRequest(**_BODY), credentials=_AS_CONTRIBUTOR,
            )

    assert raised.value.status_code == status_code


@pytest.mark.parametrize("field", ["question_id", "question", "answer"])
def test_an_answer_needs_every_field_filled(field):
    with pytest.raises(ValidationError):
        SurveyAnswerRequest(**{**_BODY, field: ""})

    with pytest.raises(ValidationError):
        SurveyAnswerRequest(**{key: value for key, value in _BODY.items() if key != field})


def test_a_free_text_answer_is_kept_as_typed():
    assert SurveyAnswerRequest(**{**_BODY, "answer": "  "}).answer == "  "


def test_http_with_a_contributor_secret_stores_the_answer():
    with _patch_store() as store:
        response = _client().post(
            "/v2/points/p-1/survey-answers", json=_BODY, headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 201
    assert response.json() == {
        "point_id": "p-1", **_BODY, "answered_at": None, "option_number": None, "options": None,
    }
    store.assert_awaited_once_with("p-1", _AS_CONTRIBUTOR, "q-1", "Condition of the place?", "Good", None, None, None)


def test_http_with_the_time_the_phone_answered_stores_it_as_that_instant():
    with _patch_store() as store:
        response = _client().post(
            "/v2/points/p-1/survey-answers", json={**_BODY, "answered_at": "2026-11-24T12:22:05-03:00"},
            headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 201
    assert response.json()["answered_at"] == "2026-11-24T12:22:05-03:00"
    assert store.await_args.args[5] == _ANSWERED_AT


def test_http_with_the_number_of_the_chosen_option_stores_it():
    with _patch_store() as store:
        response = _client().post(
            "/v2/points/p-1/survey-answers", json={**_BODY, "option_number": 3},
            headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 201
    assert response.json()["option_number"] == 3
    assert store.await_args.args[6] == 3


@pytest.mark.parametrize("number", [0, -1, "first"])
def test_http_with_an_option_number_that_is_not_a_position_is_unprocessable(number):
    with _patch_store() as store:
        response = _client().post(
            "/v2/points/p-1/survey-answers", json={**_BODY, "option_number": number},
            headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 422
    store.assert_not_awaited()


def test_http_with_the_options_the_mapper_saw_stores_them():
    with _patch_store() as store:
        response = _client().post(
            "/v2/points/p-1/survey-answers", json={**_BODY, "option_number": 2, "options": ["Good", "Fair"]},
            headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 201
    assert response.json()["options"] == ["Good", "Fair"]
    assert store.await_args.args[7] == ["Good", "Fair"]


def test_http_with_more_options_than_a_question_can_have_is_unprocessable():
    with _patch_store() as store:
        response = _client().post(
            "/v2/points/p-1/survey-answers", json={**_BODY, "options": [str(n) for n in range(11)]},
            headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 422
    store.assert_not_awaited()


def test_http_with_a_time_without_zone_is_unprocessable():
    with _patch_store() as store:
        response = _client().post(
            "/v2/points/p-1/survey-answers", json={**_BODY, "answered_at": "2026-11-24T12:22:05"},
            headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 422
    store.assert_not_awaited()


def test_http_with_a_session_answers_as_the_owner():
    with _patch_store() as store:
        response = _client(user=SimpleNamespace(id="user-1", username="joaco")).post(
            "/v2/points/p-1/survey-answers", json=_BODY,
        )

    assert response.status_code == 201
    store.assert_awaited_once_with(
        "p-1", Credentials(user_id="user-1", username="joaco"), "q-1", "Condition of the place?", "Good", None, None,
        None,
    )


def test_http_without_credentials_answers_unauthorized():
    with _patch_store() as store:
        response = _client().post("/v2/points/p-1/survey-answers", json=_BODY)

    assert response.status_code == 401
    store.assert_not_awaited()


def test_http_with_a_closed_survey_answers_conflict():
    with _patch_store(side_effect=SurveyClosed()):
        response = _client().post(
            "/v2/points/p-1/survey-answers", json=_BODY, headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 409
    assert response.json() == {"code": "survey_closed", "detail": "Survey closed."}

async def test_delete_passes_the_point_and_the_credentials_to_the_store():
    with _patch_delete() as store:
        await delete_survey_answers(point_id="p-1", credentials=_AS_CONTRIBUTOR)

    store.assert_awaited_once_with("p-1", _AS_CONTRIBUTOR)


@pytest.mark.parametrize("error, status_code, code", [
    (NotAuthorized(), 403, "not_authorized"),
    (StoreUnavailable(), 503, "storage_unavailable"),
])
async def test_delete_tells_store_errors_with_their_code(error, status_code, code):
    with _patch_delete(side_effect=error), pytest.raises(ApiError) as raised:
        await delete_survey_answers(point_id="p-1", credentials=_AS_CONTRIBUTOR)

    assert (raised.value.status_code, raised.value.code) == (status_code, code)


def test_http_delete_with_a_contributor_secret_answers_no_content():
    with _patch_delete() as store:
        response = _client().delete(
            "/v2/points/p-1/survey-answers", headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 204
    assert response.content == b""
    store.assert_awaited_once_with("p-1", _AS_CONTRIBUTOR)


def test_http_delete_with_a_session_deletes_as_the_owner():
    with _patch_delete() as store:
        response = _client(user=SimpleNamespace(id="user-1", username="joaco")).delete(
            "/v2/points/p-1/survey-answers",
        )

    assert response.status_code == 204
    store.assert_awaited_once_with("p-1", Credentials(user_id="user-1", username="joaco"))


def test_http_delete_without_credentials_answers_unauthorized():
    with _patch_delete() as store:
        response = _client().delete("/v2/points/p-1/survey-answers")

    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"
    store.assert_not_awaited()


def test_http_delete_on_a_point_of_someone_else_answers_forbidden_with_its_code():
    with _patch_delete(side_effect=NotAuthorized()):
        response = _client().delete(
            "/v2/points/p-1/survey-answers", headers={"Authorization": f"Contributor {_SECRET}"},
        )

    assert response.status_code == 403
    assert response.json() == {"code": "not_authorized", "detail": "Not authorized."}
