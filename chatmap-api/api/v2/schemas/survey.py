from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class SurveyQuestionItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    kind: Literal["single_choice", "free_text"]
    prompt: str
    options: list[str]


class SurveyAnswerItem(BaseModel):
    question: str
    answer: str


class SurveyAnswerRequest(BaseModel):
    question_id: str = Field(min_length=1)
    # The text the user saw, kept with the answer even if the owner edits or deletes the question
    question: str = Field(min_length=1)
    answer: str = Field(min_length=1)


class SurveyAnswerResponse(BaseModel):
    point_id: str
    question_id: str
    question: str
    answer: str
