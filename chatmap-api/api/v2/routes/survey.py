from fastapi import APIRouter, Depends, HTTPException

from api.v2.credentials import RequestCredentials, require_credential
from api.v2.schemas.survey import SurveyAnswerRequest, SurveyAnswerResponse
from results.error import NotAuthorized, StoreUnavailable, SurveyClosed
from store.survey_answers.store import SurveyAnswerStore

router = APIRouter()


@router.post("/points/{point_id}/survey-answers", status_code=201, dependencies=[Depends(require_credential)])
async def add_survey_answer(
        point_id: str,
        request: SurveyAnswerRequest,
        credentials: RequestCredentials,
) -> SurveyAnswerResponse:
    try:
        await SurveyAnswerStore.answer(
            point_id, credentials, request.question_id, request.question, request.answer, request.answered_at,
            request.option_number, request.options,
        )
    except NotAuthorized:
        raise HTTPException(status_code=403, detail="Not authorized.")
    except SurveyClosed:
        raise HTTPException(status_code=409, detail="Survey closed.")
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="Survey storage unavailable.")

    return SurveyAnswerResponse(point_id=point_id, **request.model_dump())
