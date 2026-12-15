import json
import os

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from hotosm_auth_fastapi import get_current_user_optional

# main.py wires up hotosm_auth_fastapi at import time, which requires these to
# be set even though these tests never talk to Hanko. Set only if missing, so
# real values (e.g. running inside the app container) still take precedence.
os.environ.setdefault("HANKO_API_URL", "http://localhost:8002")
os.environ.setdefault("COOKIE_SECRET", "dev-secret-key-min-32-bytes-long!")

from api.v2 import router as v2_router
from api.v2.errors import ERRORS, ApiError, api_error_response, call_store
from results.error import (
    ArchivedValue,
    ContributorRemoved,
    InvalidCursor,
    InvalidMember,
    InvalidRule,
    InvalidTagValue,
    InvitationNotFound,
    KeyInUse,
    KeyNameTaken,
    MapNotFound,
    MapNotLive,
    NotAuthorized,
    PointAlreadyHasMedia,
    StoreUnavailable,
    SurveyClosed,
    TooManyKeys,
    UnknownGroup,
    UnknownKey,
    UnknownTagChange,
    UnknownValue,
    UnsupportedMediaType,
    ValueInUse,
)


async def _told(error) -> ApiError:
    async def failing():
        raise error

    with pytest.raises(ApiError) as raised:
        await call_store(failing())

    return raised.value


@pytest.mark.parametrize("error, status_code, code", [
    (NotAuthorized(), 403, "not_authorized"),
    (UnknownKey("k-9"), 404, "key_not_found"),
    (UnknownValue("v-9"), 404, "value_not_found"),
    (KeyNameTaken("Fuel"), 409, "key_name_taken"),
    (KeyInUse("k-1"), 409, "key_in_use"),
    (ValueInUse(["v-1"]), 409, "value_in_use"),
    (ArchivedValue("v-1"), 409, "value_archived"),
    (TooManyKeys(10), 409, "too_many_keys"),
    (UnknownTagChange(9), 404, "change_not_found"),
    (MapNotFound(), 404, "map_not_found"),
    (UnknownGroup("c-9"), 404, "group_not_found"),
    (MapNotLive(), 409, "map_not_live"),
    (StoreUnavailable(), 503, "storage_unavailable"),
])
async def test_store_errors_are_told_over_http_with_their_code(error, status_code, code):
    told = await _told(error)

    assert (told.status_code, told.code) == (status_code, code)


# ---- the errors the app tells apart ----

@pytest.mark.parametrize("error, status_code, code", [
    (InvitationNotFound(), 404, "invitation_not_found"),
    (ContributorRemoved(), 403, "contributor_removed"),
    (UnsupportedMediaType("exe"), 415, "unsupported_media_type"),
    (PointAlreadyHasMedia("p-1"), 409, "media_already_attached"),
    (SurveyClosed(), 409, "survey_closed"),
    (InvalidCursor(), 422, "invalid_cursor"),
])
async def test_the_errors_of_the_app_are_told_with_their_code(error, status_code, code):
    told = await _told(error)

    assert (told.status_code, told.code) == (status_code, code)


@pytest.mark.parametrize("error, code", [
    (InvalidTagValue("a text is needed"), "invalid_tag_value"),
    (InvalidRule("a rule needs a word"), "invalid_rule"),
    (InvalidMember("that role does not exist"), "invalid_member"),
])
async def test_an_invalid_value_is_told_with_its_code_and_what_was_wrong(error, code):
    told = await _told(error)

    assert (told.status_code, told.code, told.detail) == (422, code, error.reason)


def test_every_error_has_a_code_of_its_own():
    codes = [code for _, code, _ in ERRORS.values()]

    assert len(codes) == len(set(codes))


async def test_a_call_that_does_not_fail_gives_its_result():
    async def working():
        return "result"

    assert await call_store(working()) == "result"


# ---- the body of an error ----

async def test_the_body_of_an_error_has_its_code_and_its_text():
    error = ApiError(status_code=409, code="survey_closed", detail="Survey closed.")

    response = await api_error_response(None, error)

    assert response.status_code == 409
    assert json.loads(response.body) == {"code": "survey_closed", "detail": "Survey closed."}


async def test_the_body_of_an_error_keeps_its_headers():
    error = ApiError(status_code=401, code="not_authenticated", detail="Not authenticated",
                     headers={"WWW-Authenticate": "Bearer"})

    response = await api_error_response(None, error)

    assert response.headers["WWW-Authenticate"] == "Bearer"


async def test_an_exception_that_is_not_an_error_of_the_api_is_raised_again():
    error = ValueError("boom")

    with pytest.raises(ValueError) as raised:
        await api_error_response(None, error)

    assert raised.value is error


def test_over_http_an_error_of_the_api_says_its_code():
    app = FastAPI()
    app.include_router(v2_router)
    app.add_exception_handler(ApiError, api_error_response)
    app.dependency_overrides[get_current_user_optional] = lambda: None

    response = TestClient(app).post("/v2/points", json={})

    assert response.status_code == 401
    assert response.json() == {"code": "not_authenticated", "detail": "Not authenticated"}
    assert response.headers["WWW-Authenticate"] == "Bearer"


def test_the_app_answers_errors_of_the_api_with_their_code():
    from main import app

    assert app.exception_handlers[ApiError] is api_error_response
