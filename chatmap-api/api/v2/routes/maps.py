from fastapi import APIRouter, Depends, HTTPException

from api.v2.credentials import RequestCredentials, require_credential
from api.v2.schemas.map import MapResponse, MapsResponse
from api.v2.schemas.survey import SurveyQuestionItem
from results.error import StoreUnavailable
from store.bot_setup.store import BotSetupStore
from store.contributors.store import ContributorStore
from store.maps.store import MapStore

router = APIRouter()


@router.get("/maps", dependencies=[Depends(require_credential)])
async def list_maps(credentials: RequestCredentials) -> MapsResponse:
    try:
        if credentials.contributor_secret is not None:
            contributed_maps = await ContributorStore.maps_of(credentials)
            maps = [MapResponse.from_contributed_map(contributed_map) for contributed_map in contributed_maps]
        elif credentials.user_id is not None:
            owned_maps = await MapStore.owned_by(credentials.user_id)
            maps = [MapResponse.from_owned_map(owned_map) for owned_map in owned_maps]
        else:
            raise HTTPException(status_code=401, detail="Not authenticated", headers={"WWW-Authenticate": "Bearer"})

        surveys = await BotSetupStore.app_surveys([item.map_id for item in maps])
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Map storage unavailable.")

    for item in maps:
        map_questions = surveys.get(item.map_id, [])
        item.survey_questions = [SurveyQuestionItem.model_validate(question) for question in map_questions]

    return MapsResponse(maps=maps)
