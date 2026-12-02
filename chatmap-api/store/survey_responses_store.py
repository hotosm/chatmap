import logging
from datetime import datetime, timezone

from sqlalchemy.exc import SQLAlchemyError
from db import session_scope, Base
from results.error import StoreUnavailable
from sqlalchemy import Column, String, select, delete
from sqlalchemy.dialects.postgresql import insert, JSONB

logger = logging.getLogger(__name__)


class SurveyResponse(Base):
    __tablename__ = "survey_responses"
    map_id = Column(String, primary_key=True)
    point_id = Column(String, primary_key=True)
    answers = Column(JSONB, nullable=False, default=dict)


def _answer(entry: dict, include_details: bool) -> dict:
    answer = {"question": entry["question"], "answer": entry["answer"]}

    # Only the v2 history asks for the details: the v1 routes keep their shape
    if include_details:
        answer["answered_at"] = entry.get("answered_at")
        answer["option_number"] = entry.get("option_number")
        answer["options"] = entry.get("options")

    return answer


class SurveyResponsesStore:
    @classmethod
    async def add_response(cls, map_id: str, point_id: str, question_id: str, question: str, answer: str,
                          answered_at: datetime | None = None, option_number: int | None = None,
                          options: list[str] | None = None) -> None:
        entry: dict = {"question": question, "answer": answer}

        # When the mapper answered, as their phone says. The bot has no such time, so it is optional
        if answered_at is not None:
            entry["answered_at"] = answered_at.astimezone(timezone.utc).isoformat()

        # The place of the chosen option in the list the mapper saw, as the bot numbers it. Only the app sends it
        if option_number is not None:
            entry["option_number"] = option_number

        # The options of a single choice question as the mapper saw them, kept like the text of the question:
        # the owner may edit or delete the question afterwards
        if options:
            entry["options"] = options

        with session_scope() as db:
            try:
                query = insert(SurveyResponse).values(
                    map_id=map_id,
                    point_id=point_id,
                    answers={question_id: entry},
                )
                # `||` merges the two JSONB objects; the incoming question_id wins.
                query = query.on_conflict_do_update(
                    index_elements=["map_id", "point_id"],
                    set_={"answers": SurveyResponse.answers.op("||")(query.excluded.answers)},
                )
                db.execute(query)
                db.commit()
                logger.debug(f"Survey response saved for point '{point_id}' on map '{map_id}'")
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Save survey response for point '{point_id}' on map '{map_id}' failed with: '{error}'")
                raise StoreUnavailable

    @classmethod
    async def answered_question_ids(cls, map_id: str, point_id: str) -> set[str]:
        with session_scope() as db:
            try:
                query = select(SurveyResponse.answers).where(
                    SurveyResponse.map_id == map_id,
                    SurveyResponse.point_id == point_id,
                )
                answers = db.execute(query).scalar_one_or_none() or {}
                return set(answers.keys())
            except SQLAlchemyError as error:
                logger.error(f"Fetch survey responses for point '{point_id}' on map '{map_id}' failed with: '{error}'")
                raise StoreUnavailable

    @classmethod
    async def responses_for_points(cls, map_id: str, point_ids: list[str],
                                   include_details: bool = False) -> dict[str, list[dict]]:
        if not point_ids:
            return {}

        with session_scope() as db:
            try:
                query = select(SurveyResponse.point_id, SurveyResponse.answers).where(
                    SurveyResponse.map_id == map_id,
                    SurveyResponse.point_id.in_(point_ids),
                )
                rows = db.execute(query).all()
                return {
                    point_id: [_answer(entry, include_details) for entry in (answers or {}).values()]
                    for point_id, answers in rows
                }
            except SQLAlchemyError as error:
                logger.error(f"Fetch survey responses for {len(point_ids)} point(s) failed with: '{error}'")
                raise StoreUnavailable

    @classmethod
    async def delete_responses(cls, map_id: str, point_id: str) -> None:
        with session_scope() as db:
            try:
                db.execute(
                    delete(SurveyResponse).where(
                        SurveyResponse.map_id == map_id,
                        SurveyResponse.point_id == point_id,
                    )
                )
                db.commit()
                logger.debug(f"Survey responses deleted for point '{point_id}' on map '{map_id}'")
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Delete survey responses for point '{point_id}' on map '{map_id}' failed with: '{error}'")
                raise StoreUnavailable
