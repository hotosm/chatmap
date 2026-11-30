from fastapi import APIRouter, HTTPException
from hotosm_auth_fastapi import CurrentUser

from api.v2.schemas.bot import (
    BotMessageItem, BotSetupRequest, BotSetupResponse, BotTemplateItem, BotTemplatesResponse, MaxAttemptsItem,
)
from results.error import InvalidBotSetup, MapNotFound, NotAuthorized, StoreUnavailable
from store.bot_setup.model import Channel, MapSetup, MaxAttempts, Setup, SetupMessage
from store.bot_setup.store import BotSetupStore

router = APIRouter()


def _setup_from_request(request: BotSetupRequest) -> Setup:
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


def _bot_setup_response(map_setup: MapSetup) -> BotSetupResponse:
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
    try:
        map_setup = await BotSetupStore.setup_of(map_id, user.id)
    except MapNotFound:
        raise HTTPException(status_code=404, detail="Map not found.")
    except NotAuthorized:
        raise HTTPException(status_code=403, detail="Not authorized.")
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Bot storage unavailable.")

    return _bot_setup_response(map_setup)


@router.put("/maps/{map_id}/bot")
async def save_bot(map_id: str, request: BotSetupRequest, user: CurrentUser) -> BotSetupResponse:
    setup = _setup_from_request(request)

    try:
        saved = await BotSetupStore.save(map_id, user.id, setup)
    except MapNotFound:
        raise HTTPException(status_code=404, detail="Map not found.")
    except NotAuthorized:
        raise HTTPException(status_code=403, detail="Not authorized.")
    except InvalidBotSetup as error:
        raise HTTPException(status_code=422, detail=error.reason)
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Bot storage unavailable.")

    return _bot_setup_response(saved)


@router.get("/bot/templates")
async def read_templates(user: CurrentUser) -> BotTemplatesResponse:
    try:
        templates = await BotSetupStore.templates_of(user.id)
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Bot storage unavailable.")

    items = [BotTemplateItem(id=template.id, name=template.name) for template in templates]

    return BotTemplatesResponse(templates=items)
