from fastapi import APIRouter, Depends

from api.v2.credentials import RequestCredentials, require_credential
from api.v2.errors import call_store
from api.v2.schemas.survey import AddSurveyAnswerRequest, AddSurveyAnswerResponse
from store.survey_answers.store import SurveyAnswerStore

router = APIRouter()


@router.post("/points/{point_id}/survey-answers", status_code=201, dependencies=[Depends(require_credential)])
async def add_survey_answer(
        point_id: str,
        request: AddSurveyAnswerRequest,
        credentials: RequestCredentials,
) -> AddSurveyAnswerResponse:
    await call_store(SurveyAnswerStore.answer(
        point_id, credentials, request.question_id, request.question, request.answer, request.answered_at,
        request.option_number, request.options,
    ))

    return AddSurveyAnswerResponse(point_id=point_id, **request.model_dump())


@router.delete("/points/{point_id}/survey-answers", status_code=204, dependencies=[Depends(require_credential)])
async def delete_survey_answers(point_id: str, credentials: RequestCredentials) -> None:
    await call_store(SurveyAnswerStore.delete_answers(point_id, credentials))
