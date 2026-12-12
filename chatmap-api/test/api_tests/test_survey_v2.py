from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from hotosm_auth_fastapi import get_current_user_optional
from pydantic import ValidationError

from api.v2 import router as v2_router
from api.v2.routes.survey import add_survey_answer
from api.v2.schemas.survey import SurveyAnswerRequest
from results.error import NotAuthorized, StoreUnavailable, SurveyClosed
from store.credentials import Credentials

_SECRET = "A" * 43
_AS_CONTRIBUTOR = Credentials(contributor_secret=_SECRET)
_BODY = {"question_id": "q-1", "question": "Condition of the place?", "answer": "Good"}


def _patch_store(**kwargs):
    return patch("api.v2.routes.survey.SurveyAnswerStore.answer", AsyncMock(**kwargs))


def _client(user=None):
    app = FastAPI()
    app.include_router(v2_router)
    app.dependency_overrides[get_current_user_optional] = lambda: user
    return TestClient(app)


# ---- POST /v2/points/{point_id}/survey-answers ----

async def test_add_passes_the_answer_to_the_store_and_returns_it():
    with _patch_store() as store:
        result = await add_survey_answer(
            point_id="p-1", request=SurveyAnswerRequest(**_BODY), credentials=_AS_CONTRIBUTOR,
        )

    store.assert_awaited_once_with("p-1", _AS_CONTRIBUTOR, "q-1", "Condition of the place?", "Good")
    assert result.model_dump() == {"point_id": "p-1", **_BODY}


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
    assert response.json() == {"point_id": "p-1", **_BODY}
    store.assert_awaited_once_with("p-1", _AS_CONTRIBUTOR, "q-1", "Condition of the place?", "Good")


def test_http_with_a_session_answers_as_the_owner():
    with _patch_store() as store:
        response = _client(user=SimpleNamespace(id="user-1", username="joaco")).post(
            "/v2/points/p-1/survey-answers", json=_BODY,
        )

    assert response.status_code == 201
    store.assert_awaited_once_with(
        "p-1", Credentials(user_id="user-1", username="joaco"), "q-1", "Condition of the place?", "Good",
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
    assert response.json() == {"detail": "Survey closed."}
