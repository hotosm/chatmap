from fastapi import APIRouter, Response

from api.v2.errors import call_store
from api.v2.schemas.contributor import JoinRequest, JoinResponse
from store.contributors.store import ContributorStore

router = APIRouter()


@router.post("/invitations/join", status_code=201)
async def join_invitation(
        join: JoinRequest,
        response: Response,
) -> JoinResponse:
    result = await call_store(ContributorStore.join(join.token, join.nickname, join.secret))

    response.status_code = 201 if result.created else 200

    return JoinResponse(
        contributor_id=result.contributor_id,
        map_id=result.map_id,
        map_name=result.map_name,
    )
