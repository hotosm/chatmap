from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import SQLAlchemyError

from results.error import MapNotFound, NotAuthorized, StoreUnavailable, SurveyClosed
from store.contributors.authorization import Owner
from store.credentials import Credentials
from store.survey_answers.repository import answer_target
from store.survey_answers.store import SurveyAnswerStore

_STORE = "store.survey_answers.store"
_AS_OWNER = Credentials(user_id="user-1", username="joaco")
_AS_CONTRIBUTOR = Credentials(contributor_secret="s" * 43)
_OWNER = Owner(user_id="user-1", username="joaco")
_CONTRIBUTOR = SimpleNamespace(id="c-1", removed_at=None)


def _target(contributor_id="c-1", bot_active=True, on_app=True):
    return SimpleNamespace(map_id="map-1", contributor_id=contributor_id, owner_id="user-1", bot_active=bot_active,
                           on_app=on_app)


def _patch_scope():
    scope = MagicMock()
    scope.return_value.__enter__.return_value = MagicMock()
    scope.return_value.__exit__.return_value = False
    return patch(f"{_STORE}.session_scope", scope)


def _patch_target(**kwargs):
    return patch(f"{_STORE}.answer_target", MagicMock(**kwargs))


def _patch_role(**kwargs):
    return patch(f"{_STORE}.role_in_map", MagicMock(**kwargs))


def _patch_add():
    return patch(f"{_STORE}.SurveyResponsesStore.add_response", AsyncMock())


async def _answer(credentials=_AS_CONTRIBUTOR, answered_at=None, option_number=None, options=None):
    await SurveyAnswerStore.answer(
        "p-1", credentials, "q-1", "Condition of the place?", "Good", answered_at, option_number, options,
    )


async def test_a_contributor_answer_on_their_own_point_is_stored_on_the_map_of_the_point():
    with _patch_scope(), _patch_target(return_value=_target()), _patch_role(return_value=_CONTRIBUTOR), \
            _patch_add() as add_response:
        await _answer()

    add_response.assert_awaited_once_with(
        map_id="map-1", point_id="p-1", question_id="q-1", question="Condition of the place?", answer="Good",
        answered_at=None, option_number=None, options=None,
    )


async def test_the_time_the_phone_answered_is_stored_with_the_answer():
    answered_at = datetime(2026, 11, 24, 12, 22, 5, tzinfo=timezone.utc)

    with _patch_scope(), _patch_target(return_value=_target()), _patch_role(return_value=_CONTRIBUTOR), \
            _patch_add() as add_response:
        await _answer(answered_at=answered_at)

    assert add_response.await_args.kwargs["answered_at"] == answered_at


async def test_the_number_of_the_chosen_option_is_stored_with_the_answer():
    with _patch_scope(), _patch_target(return_value=_target()), _patch_role(return_value=_CONTRIBUTOR), \
            _patch_add() as add_response:
        await _answer(option_number=2)

    assert add_response.await_args.kwargs["option_number"] == 2


async def test_the_options_the_mapper_saw_are_stored_with_the_answer():
    with _patch_scope(), _patch_target(return_value=_target()), _patch_role(return_value=_CONTRIBUTOR), \
            _patch_add() as add_response:
        await _answer(option_number=1, options=["Good", "Bad"])

    assert add_response.await_args.kwargs["options"] == ["Good", "Bad"]


async def test_the_owner_answers_on_any_point_of_the_map():
    with _patch_scope(), _patch_target(return_value=_target(contributor_id="someone")), \
            _patch_role(return_value=_OWNER), _patch_add() as add_response:
        await _answer(_AS_OWNER)

    add_response.assert_awaited_once()


async def test_an_answer_on_a_point_that_does_not_exist_is_not_authorized():
    with _patch_scope(), _patch_target(return_value=None), _patch_add() as add_response:
        with pytest.raises(NotAuthorized):
            await _answer()

    add_response.assert_not_awaited()


async def test_a_contributor_cannot_answer_on_a_point_of_someone_else():
    with _patch_scope(), _patch_target(return_value=_target(contributor_id="c-2")), \
            _patch_role(return_value=_CONTRIBUTOR), _patch_add() as add_response:
        with pytest.raises(NotAuthorized):
            await _answer()

    add_response.assert_not_awaited()


@pytest.mark.parametrize("error", [MapNotFound(), NotAuthorized()])
async def test_someone_without_a_role_in_the_map_is_not_authorized(error):
    with _patch_scope(), _patch_target(return_value=_target()), _patch_role(side_effect=error), \
            _patch_add() as add_response:
        with pytest.raises(NotAuthorized):
            await _answer()

    add_response.assert_not_awaited()


@pytest.mark.parametrize("bot_active, on_app", [(False, True), (True, False), (False, False)])
async def test_an_answer_is_not_stored_when_the_survey_is_closed_on_the_app(bot_active, on_app):
    with _patch_scope(), _patch_target(return_value=_target(bot_active=bot_active, on_app=on_app)), \
            _patch_role(return_value=_CONTRIBUTOR), _patch_add() as add_response:
        with pytest.raises(SurveyClosed):
            await _answer()

    add_response.assert_not_awaited()


async def test_a_failed_lookup_reports_the_store_unavailable():
    with _patch_scope(), _patch_target(side_effect=SQLAlchemyError("boom")):
        with pytest.raises(StoreUnavailable):
            await _answer()


def _patch_delete():
    return patch(f"{_STORE}.SurveyResponsesStore.delete_responses", AsyncMock())


async def _delete(credentials=_AS_CONTRIBUTOR):
    await SurveyAnswerStore.delete_answers("p-1", credentials)


async def test_a_contributor_deletes_the_answers_of_their_own_point_on_its_map():
    with _patch_scope(), _patch_target(return_value=_target()), _patch_role(return_value=_CONTRIBUTOR), \
            _patch_delete() as delete_responses:
        await _delete()

    delete_responses.assert_awaited_once_with(map_id="map-1", point_id="p-1")


async def test_the_owner_deletes_the_answers_of_any_point_of_the_map():
    with _patch_scope(), _patch_target(return_value=_target(contributor_id="someone")), \
            _patch_role(return_value=_OWNER), _patch_delete() as delete_responses:
        await _delete(_AS_OWNER)

    delete_responses.assert_awaited_once_with(map_id="map-1", point_id="p-1")


@pytest.mark.parametrize("bot_active, on_app", [(False, True), (True, False), (False, False)])
async def test_answers_are_deleted_even_when_the_survey_was_turned_off(bot_active, on_app):
    with _patch_scope(), _patch_target(return_value=_target(bot_active=bot_active, on_app=on_app)), \
            _patch_role(return_value=_CONTRIBUTOR), _patch_delete() as delete_responses:
        await _delete()

    delete_responses.assert_awaited_once()


async def test_a_contributor_cannot_delete_the_answers_of_a_point_of_someone_else():
    with (
        _patch_scope(),
        _patch_target(return_value=_target(contributor_id="c-2")),
        _patch_role(return_value=_CONTRIBUTOR),
        _patch_delete() as delete_responses,
        pytest.raises(NotAuthorized),
    ):
        await _delete()

    delete_responses.assert_not_awaited()


async def test_deleting_the_answers_of_a_point_that_does_not_exist_is_not_authorized():
    with (
        _patch_scope(),
        _patch_target(return_value=None),
        _patch_delete() as delete_responses,
        pytest.raises(NotAuthorized),
    ):
        await _delete()

    delete_responses.assert_not_awaited()


@pytest.mark.parametrize("error", [MapNotFound(), NotAuthorized()])
async def test_someone_without_a_role_in_the_map_cannot_delete_answers(error):
    with (
        _patch_scope(),
        _patch_target(return_value=_target()),
        _patch_role(side_effect=error),
        _patch_delete() as delete_responses,
        pytest.raises(NotAuthorized),
    ):
        await _delete()

    delete_responses.assert_not_awaited()


async def test_a_failed_lookup_when_deleting_reports_the_store_unavailable():
    with (
        _patch_scope(),
        _patch_target(side_effect=SQLAlchemyError("boom")),
        _patch_delete() as delete_responses,
        pytest.raises(StoreUnavailable),
    ):
        await _delete()

    delete_responses.assert_not_awaited()


def test_the_survey_of_a_point_is_open_on_the_app_with_the_app_channel():
    db = MagicMock()

    answer_target(db, "p-1")

    sql = str(db.execute.call_args.args[0].compile(dialect=postgresql.dialect()))
    assert "EXISTS (SELECT * \nFROM bot_channels" in sql
    assert "maps.bot_active" in sql
    assert "points.id = %(id_1)s" in sql
