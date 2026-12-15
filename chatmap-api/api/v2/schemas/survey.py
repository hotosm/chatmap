from pydantic import AwareDatetime, BaseModel, Field


class HistoryPointSurveyAnswer(BaseModel):
    question: str
    answer: str
    answered_at: AwareDatetime | None = None
    option_number: int | None = None
    options: list[str] | None = None


class AddSurveyAnswerRequest(BaseModel):
    question_id: str = Field(min_length=1)
    question: str = Field(min_length=1)
    answer: str = Field(min_length=1)
    answered_at: AwareDatetime | None = None
    option_number: int | None = Field(default=None, ge=1)
    options: list[str] | None = Field(default=None, max_length=10)


class AddSurveyAnswerResponse(BaseModel):
    point_id: str
    question_id: str
    question: str
    answer: str
    answered_at: AwareDatetime | None = None
    option_number: int | None = None
    options: list[str] | None = None
