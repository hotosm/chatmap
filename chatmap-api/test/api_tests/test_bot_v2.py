from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from api.v2.routes.bot import read_bot, read_templates, save_bot
from api.v2.schemas.bot import BotSetupRequest
from bot.configured_messages import BotStep
from results.error import InvalidBotSetup, MapNotFound, NotAuthorized, StoreUnavailable
from store.bot_setup.model import Channel, MapSetup, MaxAttempts, Setup, SetupMessage, Template

_QUESTION = SetupMessage(id="q-1", bot_step=BotStep.SINGLE_CHOICE, position=0, prompt="Condition?",
                         error_message="Pick a number", options=["Good", "Bad"])
_ATTEMPTS = MaxAttempts(id="a-1", max_attempts_quantity=5, notify_message="Too many tries", to_restart="Restart",
                        to_cancel="Cancel")


def _user(user_id="user-1"):
    return SimpleNamespace(id=user_id)


def _map_setup(is_live=True, channels=frozenset({Channel.APP, Channel.WHATSAPP}), keyword="echo"):
    return MapSetup(
        is_live=is_live,
        setup=Setup(bot_active=True, channels=channels, messages=[_QUESTION], max_attempts_messages=_ATTEMPTS,
                    keyword=keyword),
    )


def _patch_store(method, **kwargs):
    return patch(f"api.v2.routes.bot.BotSetupStore.{method}", AsyncMock(**kwargs))


def _request(**overrides):
    return BotSetupRequest.model_validate({
        "bot_active": True,
        "channels": ["app"],
        "messages": [{"bot_step": "free_text", "position": 0, "prompt": "Any comment?"}],
        "max_attempts_messages": {"notify_message": "Too many tries"},
        **overrides,
    })


_RESPONSE = {
    "is_live": True,
    "bot_active": True,
    "channels": ["whatsapp", "app"],
    "keyword": "echo",
    "messages": [{"id": "q-1", "bot_step": "single_choice", "position": 0, "prompt": "Condition?",
                  "error_message": "Pick a number", "options": ["Good", "Bad"]}],
    "max_attempts_messages": {"id": "a-1", "max_attempts_quantity": 5, "notify_message": "Too many tries",
                              "to_restart": "Restart", "to_cancel": "Cancel"},
}


# ---- GET /v2/maps/{map_id}/bot ----

async def test_read_bot_returns_the_setup_of_the_map_of_the_owner():
    with _patch_store("setup_of", return_value=_map_setup()) as store:
        result = await read_bot(map_id="map-1", user=_user())

    store.assert_awaited_once_with("map-1", "user-1")
    assert result.model_dump(mode="json") == _RESPONSE


@pytest.mark.parametrize("error, status_code", [
    (MapNotFound(), 404),
    (NotAuthorized(), 403),
    (StoreUnavailable(), 503),
])
async def test_read_bot_maps_store_errors_to_http(error, status_code):
    with _patch_store("setup_of", side_effect=error):
        with pytest.raises(HTTPException) as raised:
            await read_bot(map_id="map-1", user=_user())

    assert raised.value.status_code == status_code


# ---- PUT /v2/maps/{map_id}/bot ----

async def test_save_bot_passes_the_setup_to_the_store_and_returns_what_was_saved():
    with _patch_store("save", return_value=_map_setup()) as store:
        result = await save_bot(map_id="map-1", request=_request(keyword="echo"), user=_user())

    store.assert_awaited_once_with("map-1", "user-1", Setup(
        bot_active=True,
        keyword="echo",
        channels=frozenset({Channel.APP}),
        messages=[SetupMessage(id=None, bot_step=BotStep.FREE_TEXT, position=0, prompt="Any comment?",
                               error_message=None, options=[])],
        max_attempts_messages=MaxAttempts(notify_message="Too many tries"),
    ))
    assert result.model_dump(mode="json") == _RESPONSE


async def test_save_bot_answers_unprocessable_with_the_broken_rule():
    with _patch_store("save", side_effect=InvalidBotSetup("the bot needs at least one channel")):
        with pytest.raises(HTTPException) as raised:
            await save_bot(map_id="map-1", request=_request(channels=[]), user=_user())

    assert raised.value.status_code == 422
    assert raised.value.detail == "the bot needs at least one channel"


@pytest.mark.parametrize("error, status_code", [
    (MapNotFound(), 404),
    (NotAuthorized(), 403),
    (StoreUnavailable(), 503),
])
async def test_save_bot_maps_store_errors_to_http(error, status_code):
    with _patch_store("save", side_effect=error):
        with pytest.raises(HTTPException) as raised:
            await save_bot(map_id="map-1", request=_request(), user=_user())

    assert raised.value.status_code == status_code


def test_a_setup_with_an_unknown_channel_is_rejected():
    with pytest.raises(ValidationError):
        _request(channels=["telegram"])


def test_a_setup_without_channels_field_is_rejected():
    with pytest.raises(ValidationError):
        BotSetupRequest.model_validate({"bot_active": False})


# ---- GET /v2/bot/templates ----

async def test_read_templates_returns_the_candidate_maps_of_the_owner():
    templates = [Template(id="map-2", name="Sidewalks"), Template(id="map-3", name=None)]

    with _patch_store("templates_of", return_value=templates) as store:
        result = await read_templates(user=_user())

    store.assert_awaited_once_with("user-1")
    assert result.model_dump() == {
        "templates": [{"id": "map-2", "name": "Sidewalks"}, {"id": "map-3", "name": None}],
    }


async def test_read_templates_answers_unavailable_when_the_store_fails():
    with _patch_store("templates_of", side_effect=StoreUnavailable()):
        with pytest.raises(HTTPException) as raised:
            await read_templates(user=_user())

    assert raised.value.status_code == 503
