from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response

from api.v2.credentials import RequestCredentials, require_contributor_secret, require_credential
from api.v2.schemas.point import CreatePointRequest, CreatePointResponse, HistoryPointResponse, HistoryResponse
from api.v2.schemas.survey import SurveyAnswerItem
from results.error import InvalidCursor, MapNotFound, NotAuthorized, PlaceNameTaken, StoreUnavailable
from store.contributors.authorization import Owner
from store.contributors.model import Contributor
from store.contributors.store import ContributorStore
from store.maps.store import MapStore
from store.points.store import PointStore
from store.survey_responses_store import SurveyResponsesStore

router = APIRouter()


async def point_author(point: CreatePointRequest, credentials: RequestCredentials) -> Owner | Contributor:
    try:
        return await MapStore.role_of(point.map_id, credentials)
    except MapNotFound:
        raise HTTPException(status_code=404, detail="Map not found.")
    except NotAuthorized:
        raise HTTPException(status_code=403, detail="Not authorized.")
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Point storage unavailable.")


PointAuthor = Annotated[Owner | Contributor, Depends(point_author)]


async def history_contributor(map_id: str, credentials: RequestCredentials) -> Contributor:
    try:
        return await ContributorStore.active_in(map_id, credentials)
    except NotAuthorized:
        raise HTTPException(status_code=403, detail="Not authorized.")
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Point storage unavailable.")


HistoryContributor = Annotated[Contributor, Depends(history_contributor)]


@router.post("/points", status_code=201, dependencies=[Depends(require_credential)])
async def create_point(
        point: CreatePointRequest,
        response: Response,
        author: PointAuthor,
) -> CreatePointResponse:
    try:
        creation = await PointStore.create_point(
            map_id=point.map_id,
            author=author,
            latitude=point.latitude,
            longitude=point.longitude,
            time=point.time,
            message=point.message,
        )
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Point storage unavailable.")
    except PlaceNameTaken:
        raise HTTPException(status_code=409, detail="A place of this map already has that name.")

    response.status_code = 201 if creation.created else 200

    return CreatePointResponse(id=creation.id)


@router.get("/maps/{map_id}/points", dependencies=[Depends(require_contributor_secret)])
async def list_points(
        map_id: str,
        contributor: HistoryContributor,
        cursor: str | None = None,
) -> HistoryResponse:
    try:
        page = await PointStore.contributor_points(map_id, contributor, cursor)
        point_ids = [point.id for point in page.points]
        answers = await SurveyResponsesStore.responses_for_points(map_id, point_ids, include_details=True)
    except InvalidCursor:
        raise HTTPException(status_code=422, detail="Invalid cursor.")
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Point storage unavailable.")

    points = []
    for history_point in page.points:
        point_answers = answers.get(history_point.id, [])

        point = HistoryPointResponse.model_validate(history_point)
        point.survey_answers = [SurveyAnswerItem(**answer) for answer in point_answers]
        points.append(point)

    return HistoryResponse(points=points, next=page.next)
