from fastapi import APIRouter, HTTPException
from hotosm_auth_fastapi import CurrentUser

from api.v2.schemas.bot import BotSetupRequest, BotSetupResponse, BotTemplateItem, BotTemplatesResponse
from results.error import InvalidBotSetup, MapNotFound, NotAuthorized, StoreUnavailable
from store.bot_setup.store import BotSetupStore

router = APIRouter()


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

    return BotSetupResponse.from_map_setup(map_setup)


@router.put("/maps/{map_id}/bot")
async def save_bot(map_id: str, request: BotSetupRequest, user: CurrentUser) -> BotSetupResponse:
    setup = request.to_setup()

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

    return BotSetupResponse.from_map_setup(saved)


@router.get("/bot/templates")
async def read_templates(user: CurrentUser) -> BotTemplatesResponse:
    try:
        templates = await BotSetupStore.templates_of(user.id)
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Bot storage unavailable.")

    items = [BotTemplateItem(id=template.id, name=template.name) for template in templates]

    return BotTemplatesResponse(templates=items)
