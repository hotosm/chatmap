import logging
from datetime import datetime

from sqlalchemy.exc import SQLAlchemyError

from db import session_scope
from results.error import MapNotFound, NotAuthorized, StoreUnavailable, SurveyClosed
from store.contributors.authorization import Owner, role_in_map
from store.credentials import Credentials
from store.survey_answers.repository import answer_target
from store.survey_responses_store import SurveyResponsesStore

logger = logging.getLogger(__name__)


def _authorized_point(point_id: str, credentials: Credentials):
    with session_scope() as db:
        try:
            target = answer_target(db, point_id)

            if target is None:
                raise NotAuthorized

            author = role_in_map(db, target.map_id, target.owner_id, credentials)
        except MapNotFound:
            raise NotAuthorized
        except SQLAlchemyError as error:
            logger.error(f"Fetch point '{point_id}' and who touches its answers failed with: '{error}'")
            raise StoreUnavailable

    if not isinstance(author, Owner) and target.contributor_id != author.id:
        raise NotAuthorized

    return target


class SurveyAnswerStore:

    @classmethod
    async def answer(cls, point_id: str, credentials: Credentials, question_id: str, question: str,
                     answer: str, answered_at: datetime | None = None, option_number: int | None = None,
                     options: list[str] | None = None) -> None:
        target = _authorized_point(point_id, credentials)

        # Decided when the answer arrives, whenever it was answered: the phone may have kept it offline
        if not (target.bot_active and target.on_app):
            raise SurveyClosed

        await SurveyResponsesStore.add_response(
            map_id=target.map_id, point_id=point_id, question_id=question_id, question=question, answer=answer,
            answered_at=answered_at, option_number=option_number, options=options,
        )

    @classmethod
    async def delete_answers(cls, point_id: str, credentials: Credentials) -> None:
        target = _authorized_point(point_id, credentials)

        await SurveyResponsesStore.delete_responses(map_id=target.map_id, point_id=point_id)
