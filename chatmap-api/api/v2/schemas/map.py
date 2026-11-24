from typing import Literal

from pydantic import BaseModel

from api.v2.schemas.survey import SurveyQuestionItem


class MapResponse(BaseModel):
    map_id: str
    map_name: str | None
    role: Literal["owner", "contributor"]
    nickname: str | None
    # Empty unless the bot of the map is on and works on the app
    survey_questions: list[SurveyQuestionItem] = []


class MapsResponse(BaseModel):
    maps: list[MapResponse]
