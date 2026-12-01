from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field


class SurveyQuestionItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    kind: Literal["single_choice", "free_text"]
    prompt: str
    options: list[str]


class SurveyAnswerItem(BaseModel):
    question: str
    answer: str
    # When the mapper answered, as their phone says; null for an answer that was given without it
    answered_at: AwareDatetime | None = None
    # Which option of a single choice question was chosen, counting from 1 as the list the mapper saw; null otherwise
    option_number: int | None = None
    # The options of a single choice question as the mapper saw them, to show them with the answer; null otherwise
    options: list[str] | None = None


class SurveyAnswerRequest(BaseModel):
    question_id: str = Field(min_length=1)
    # The text the user saw, kept with the answer even if the owner edits or deletes the question
    question: str = Field(min_length=1)
    answer: str = Field(min_length=1)
    # Shown with the answer; it plays no part in whether the answer is stored
    answered_at: AwareDatetime | None = None
    # The position of the chosen option, shown with it; the answer is still the text of the option
    option_number: int | None = Field(default=None, ge=1)
    # The list the mapper saw, shown with the answer; at most as many as a question can have
    options: list[str] | None = Field(default=None, max_length=10)


class SurveyAnswerResponse(BaseModel):
    point_id: str
    question_id: str
    question: str
    answer: str
    answered_at: AwareDatetime | None = None
    option_number: int | None = None
    options: list[str] | None = None
