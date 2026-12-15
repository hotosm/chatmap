from fastapi import APIRouter, Depends

from api.v2.credentials import RequestCredentials, require_credential
from api.v2.errors import ApiError, call_store
from api.v2.schemas.map import MapResponse, MapsResponse
from api.v2.schemas.survey import SurveyQuestionItem
from store.bot_setup.store import BotSetupStore
from store.contributors.store import ContributorStore
from store.maps.store import MapStore

router = APIRouter()


@router.get("/maps", dependencies=[Depends(require_credential)])
async def list_maps(credentials: RequestCredentials) -> MapsResponse:
    if credentials.contributor_secret is not None:
        contributed_maps = await call_store(ContributorStore.maps_of(credentials))
        maps = [MapResponse.from_contributed_map(contributed_map) for contributed_map in contributed_maps]
    elif credentials.user_id is not None:
        owned_maps = await call_store(MapStore.owned_by(credentials.user_id))
        maps = [MapResponse.from_owned_map(owned_map) for owned_map in owned_maps]
    else:
        raise ApiError(
            status_code=401, code="not_authenticated", detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )

    surveys = await call_store(BotSetupStore.app_surveys([item.map_id for item in maps]))

    for item in maps:
        map_questions = surveys.get(item.map_id, [])
        item.survey_questions = [SurveyQuestionItem.model_validate(question) for question in map_questions]

    return MapsResponse(maps=maps)
