from typing import Annotated

from fastapi import APIRouter, Depends, Response
from pydantic import AwareDatetime

from api.v2.credentials import (
    RequestCredentials,
    require_contributor_secret,
    require_credential,
)
from api.v2.errors import call_store
from api.v2.schemas.point import (
    CreatePointRequest,
    CreatePointResponse,
    HistoryPointResponse,
    HistoryResponse,
)
from api.v2.schemas.survey import HistoryPointSurveyAnswer
from store.contributors.authorization import Owner
from store.contributors.model import Contributor
from store.contributors.store import ContributorStore
from store.maps.store import MapStore
from store.points.store import PointStore
from store.survey_responses_store import SurveyResponsesStore

router = APIRouter()


async def point_author(point: CreatePointRequest, credentials: RequestCredentials) -> Owner | Contributor:
    return await call_store(MapStore.role_of(point.map_id, credentials))


PointAuthor = Annotated[Owner | Contributor, Depends(point_author)]


async def history_contributor(map_id: str, credentials: RequestCredentials) -> Contributor:
    return await call_store(ContributorStore.active_in(map_id, credentials))


HistoryContributor = Annotated[Contributor, Depends(history_contributor)]


@router.post("/points", status_code=201, dependencies=[Depends(require_credential)])
async def create_point(
        point: CreatePointRequest,
        response: Response,
        author: PointAuthor,
) -> CreatePointResponse:
    creation = await call_store(PointStore.create_point(
        map_id=point.map_id,
        author=author,
        latitude=point.latitude,
        longitude=point.longitude,
        time=point.time,
        message=point.message,
    ))

    response.status_code = 201 if creation.created else 200

    return CreatePointResponse(id=creation.id)


@router.get("/maps/{map_id}/points", dependencies=[Depends(require_contributor_secret)])
async def list_points(
        map_id: str,
        contributor: HistoryContributor,
        cursor: str | None = None,
        before: AwareDatetime | None = None,
) -> HistoryResponse:
    page = await call_store(PointStore.contributor_points(map_id, contributor, cursor, before))
    point_ids = [point.id for point in page.points]
    answers = await call_store(SurveyResponsesStore.responses_for_points(map_id, point_ids, include_details=True))

    points = []
    for history_point in page.points:
        point_answers = answers.get(history_point.id, [])

        point = HistoryPointResponse.model_validate(history_point)
        point.survey_answers = [HistoryPointSurveyAnswer(**answer) for answer in point_answers]
        points.append(point)

    return HistoryResponse(points=points, next=page.next)
