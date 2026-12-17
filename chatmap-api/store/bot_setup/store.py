import logging
from collections import defaultdict

from sqlalchemy.exc import SQLAlchemyError

from bot.configured_messages import BotStep
from db import session_scope
from results.error import InvalidBotSetup, MapNotFound, NotAuthorized, StoreUnavailable
from store.bot_configured_messages_store import BotMessage, replace_messages
from store.bot_setup.model import Channel, MapSetup, MaxAttempts, Setup, SetupMessage, SurveyQuestion, Template
from store.bot_setup.repository import (
    app_survey_questions, channels_of_maps, configuration_for_map, keyword_of_maps, map_state,
    messages_of_maps, owned_maps_newest_first, replace_channels, rows_of_config, set_bot_active,
    stored_channels, survey_question_count, upsert_configuration,
)
from store.bot_setup.rules import effective_channels, setup_problem, stays_on_after_unlinking

logger = logging.getLogger(__name__)


def _setup(bot_active: bool, channels: set[Channel], rows: list[BotMessage],
           keyword: str | None = None) -> Setup:
    attempts = next((row for row in rows if row.bot_step == BotStep.MAX_ATTEMPTS), None)

    return Setup(
        bot_active=bot_active,
        channels=frozenset(channels),
        messages=[SetupMessage.model_validate(row) for row in rows if row.bot_step != BotStep.MAX_ATTEMPTS],
        keyword=keyword,
        max_attempts_messages=MaxAttempts(
            id=attempts.id,
            max_attempts_quantity=attempts.max_attempts_quantity,
            notify_message=attempts.content,
            to_restart=attempts.to_restart,
            to_cancel=attempts.to_cancel,
        ) if attempts else MaxAttempts(),
    )


def _stored_messages(setup: Setup) -> list[dict]:
    # The max attempts message is stored as one more row, as the v1 route does
    attempts = setup.max_attempts_messages

    messages = [message.model_dump() for message in setup.messages]
    max_attempts_row = {
        "id": attempts.id,
        "bot_step": BotStep.MAX_ATTEMPTS,
        "position": None,
        "prompt": attempts.notify_message,
        "error_message": None,
        "options": [],
        "max_attempts_quantity": attempts.max_attempts_quantity,
        "to_restart": attempts.to_restart,
        "to_cancel": attempts.to_cancel,
    }

    return messages + [max_attempts_row]


def _owned_state(db, map_id: str, user_id: str):
    state = map_state(db, map_id)

    if state is None:
        raise MapNotFound
    if state.owner_id != user_id:
        raise NotAuthorized

    return state


def _map_setup(db, map_id: str, is_live: bool, bot_active: bool) -> MapSetup:
    # An unlinked map that only had WhatsApp is left with the app, which is what saving it will store
    channels = effective_channels(stored_channels(db, map_id), is_live) or {Channel.APP}
    configuration = configuration_for_map(db, map_id)
    rows = rows_of_config(db, configuration.id) if configuration is not None else []

    return MapSetup(
        is_live=is_live,
        setup=_setup(bot_active, channels, rows, configuration.keyword if configuration is not None else None),
    )


def bot_active_after_unlinking(db, map_id: str, bot_active: bool) -> bool:
    if not bot_active:
        return False

    return stays_on_after_unlinking(stored_channels(db, map_id), survey_question_count(db, map_id))


class BotSetupStore:

    @classmethod
    async def setup_of(cls, map_id: str, user_id: str) -> MapSetup:
        with session_scope() as db:
            try:
                state = _owned_state(db, map_id, user_id)

                return _map_setup(db, map_id, state.is_live, state.bot_active)
            except SQLAlchemyError as error:
                logger.error(f"Fetch the bot setup of map '{map_id}' failed with: '{error}'")
                raise StoreUnavailable

    @classmethod
    async def save(cls, map_id: str, user_id: str, setup: Setup) -> MapSetup:
        with session_scope() as db:
            try:
                state = _owned_state(db, map_id, user_id)

                if Channel.WHATSAPP in setup.channels and not state.is_live:
                    problem = "WhatsApp can only be a channel of a map linked to it"
                else:
                    problem = setup_problem(setup)
                if problem is not None:
                    raise InvalidBotSetup(problem)

                configuration = upsert_configuration(db, map_id, (setup.keyword or "").strip() or None)
                replace_messages(db, configuration.id, _stored_messages(setup))
                replace_channels(db, map_id, setup.channels)
                set_bot_active(db, map_id, setup.bot_active)
                db.commit()

                return _map_setup(db, map_id, state.is_live, setup.bot_active)
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Save the bot setup of map '{map_id}' failed with: '{error}'")
                raise StoreUnavailable

    @classmethod
    async def templates_of(cls, user_id: str) -> list[Template]:
        with session_scope() as db:
            try:
                maps = owned_maps_newest_first(db, user_id)
                map_ids = [row.id for row in maps]

                if not map_ids:
                    return []

                messages = defaultdict(list)
                for map_id, row in messages_of_maps(db, map_ids):
                    messages[map_id].append(row)

                keywords = keyword_of_maps(db, map_ids)

                channels = defaultdict(set)
                for map_id, channel in channels_of_maps(db, map_ids):
                    channels[map_id].add(channel)

                # Judged by its content, as if turned on with its own channels: whether the map is still
                # linked doesn't matter, since the bot of an unlinked map is the usual start for the next one
                templates = []
                for row in maps:
                    map_channels = channels[row.id] or {Channel.WHATSAPP}
                    setup = _setup(True, map_channels, messages[row.id], keywords.get(row.id))

                    if setup_problem(setup) is None:
                        templates.append(Template(id=row.id, name=row.name))

                return templates
            except SQLAlchemyError as error:
                logger.error(f"Fetch the bot templates of owner '{user_id}' failed with: '{error}'")
                raise StoreUnavailable

    @classmethod
    async def app_surveys(cls, map_ids: list[str]) -> dict[str, list[SurveyQuestion]]:
        if not map_ids:
            return {}

        with session_scope() as db:
            try:
                rows = app_survey_questions(db, map_ids)
            except SQLAlchemyError as error:
                logger.error(f"Fetch the surveys of {len(map_ids)} map(s) failed with: '{error}'")
                raise StoreUnavailable

        surveys = defaultdict(list)
        for row in rows:
            surveys[row.map_id].append(SurveyQuestion.model_validate(row))

        return dict(surveys)
