from fastapi import APIRouter, HTTPException
from hotosm_auth_fastapi import CurrentUser

from api.v2.schemas.bot import (
    BotMessageItem, BotSetupRequest, BotSetupResponse, BotTemplateItem, BotTemplatesResponse, MaxAttemptsItem,
)
from results.error import InvalidBotSetup, MapNotFound, NotAuthorized, StoreUnavailable
from store.bot_setup.model import Channel, MapSetup, MaxAttempts, Setup, SetupMessage
from store.bot_setup.store import BotSetupStore

router = APIRouter()


async def _call_store(store_call):
    try:
        return await store_call
    except MapNotFound:
        raise HTTPException(status_code=404, detail="Map not found.")
    except NotAuthorized:
        raise HTTPException(status_code=403, detail="Not authorized.")
    except InvalidBotSetup as error:
        raise HTTPException(status_code=422, detail=error.reason)
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Bot storage unavailable.")


def _setup(request: BotSetupRequest) -> Setup:
    attempts = request.max_attempts_messages

    return Setup(
        bot_active=request.bot_active,
        channels=frozenset(request.channels),
        messages=[
            SetupMessage(
                id=message.id,
                bot_step=message.bot_step,
                position=message.position,
                prompt=message.prompt,
                error_message=message.error_message,
                options=message.options,
            )
            for message in request.messages
        ],
        max_attempts=MaxAttempts(**attempts.model_dump()),
    )


def _response(map_setup: MapSetup) -> BotSetupResponse:
    setup = map_setup.setup

    return BotSetupResponse(
        is_live=map_setup.is_live,
        bot_active=setup.bot_active,
        # In the order the channels are declared, so the same setup always reads the same
        channels=[channel for channel in Channel if channel in setup.channels],
        messages=[
            BotMessageItem(
                id=message.id,
                bot_step=message.bot_step,
                position=message.position,
                prompt=message.prompt,
                error_message=message.error_message,
                options=message.options,
            )
            for message in setup.messages
        ],
        max_attempts_messages=MaxAttemptsItem(
            id=setup.max_attempts.id,
            max_attempts_quantity=setup.max_attempts.max_attempts_quantity,
            notify_message=setup.max_attempts.notify_message,
            to_restart=setup.max_attempts.to_restart,
            to_cancel=setup.max_attempts.to_cancel,
        ),
    )


@router.get("/maps/{map_id}/bot")
async def read_bot(map_id: str, user: CurrentUser) -> BotSetupResponse:
    return _response(await _call_store(BotSetupStore.setup_of(map_id, user.id)))


@router.put("/maps/{map_id}/bot")
async def save_bot(map_id: str, request: BotSetupRequest, user: CurrentUser) -> BotSetupResponse:
    return _response(await _call_store(BotSetupStore.save(map_id, user.id, _setup(request))))


@router.get("/bot/templates")
async def read_templates(user: CurrentUser) -> BotTemplatesResponse:
    templates = await _call_store(BotSetupStore.templates_of(user.id))

    return BotTemplatesResponse(templates=[BotTemplateItem(id=item.id, name=item.name) for item in templates])
