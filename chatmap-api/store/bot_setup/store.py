import logging
from collections import defaultdict

from sqlalchemy.exc import SQLAlchemyError

from bot.configured_messages import SURVEY_STEPS, BotStep
from db import session_scope
from results.error import InvalidBotSetup, MapNotFound, NotAuthorized, StoreUnavailable
from store.bot_configured_messages_store import (
    BotMessage,
    max_attempts_of,
    replace_messages,
)
from store.bot_setup.model import (
    AppBot,
    AppBotMaxAttempts,
    AppBotQuestion,
    AppBotStep,
    Channel,
    MapSetup,
    MaxAttempts,
    QuestionKind,
    Setup,
    SetupMessage,
    Template,
)
from store.bot_setup.repository import (
    channels_of_maps,
    configuration_for_map,
    keyword_of_maps,
    map_ids_with_the_bot_on_the_app,
    map_state,
    messages_of_maps,
    owned_maps_newest_first,
    replace_channels,
    rows_of_config,
    set_bot_active,
    stored_channels,
    upsert_configuration,
)
from store.bot_setup.rules import (
    effective_channels,
    setup_problem,
    stays_on_after_unlinking,
)

logger = logging.getLogger(__name__)


def _setup_max_attempts(row: BotMessage) -> MaxAttempts:
    values = max_attempts_of(row)

    return MaxAttempts(
        id=row.id,
        max_attempts_quantity=values.max_attempts_quantity,
        notify_message=values.notify_message,
        to_restart=values.to_restart,
        to_cancel=values.to_cancel,
    )


def _setup(bot_active: bool, channels: set[Channel], rows: list[BotMessage],
           keyword: str | None = None) -> Setup:
    attempts = next((row for row in rows if row.bot_step == BotStep.MAX_ATTEMPTS), None)

    return Setup(
        bot_active=bot_active,
        channels=frozenset(channels),
        messages=[SetupMessage.model_validate(row) for row in rows if row.bot_step != BotStep.MAX_ATTEMPTS],
        keyword=keyword,
        max_attempts_messages=_setup_max_attempts(attempts) if attempts else MaxAttempts(),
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


def _app_step(row: BotMessage) -> AppBotStep:
    return AppBotStep(prompt=row.content, error_message=row.error_message or "")


def _app_question(row: BotMessage) -> AppBotQuestion:
    return AppBotQuestion(
        id=row.id,
        kind=QuestionKind(row.bot_step.value),
        prompt=row.content,
        error_message=row.error_message or "",
        options=list(row.options),
    )


def _app_bot(rows: list[BotMessage], keyword: str | None = None) -> AppBot | None:
    if setup_problem(_setup(True, {Channel.APP}, rows, keyword)) is not None:
        return None

    row_of_step = {row.bot_step: row for row in rows if row.bot_step not in SURVEY_STEPS}
    questions = [row for row in rows if row.bot_step in SURVEY_STEPS]
    max_attempts = max_attempts_of(row_of_step[BotStep.MAX_ATTEMPTS])

    return AppBot(
        start=row_of_step[BotStep.START].content,
        location=_app_step(row_of_step[BotStep.LOCATION]),
        media=_app_step(row_of_step[BotStep.MEDIA]),
        end=row_of_step[BotStep.END].content,
        max_attempts=AppBotMaxAttempts(
            max_attempts_quantity=max_attempts.max_attempts_quantity,
            notify_message=max_attempts.notify_message,
            to_restart=max_attempts.to_restart,
            to_cancel=max_attempts.to_cancel,
        ),
        survey_questions=[_app_question(question) for question in questions],
    )


def bot_active_after_unlinking(db, map_id: str, bot_active: bool) -> bool:
    if not bot_active:
        return False

    return stays_on_after_unlinking(stored_channels(db, map_id))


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
    async def app_bots(cls, map_ids: list[str]) -> dict[str, AppBot]:
        with session_scope() as db:
            try:
                on_the_app = map_ids_with_the_bot_on_the_app(db, map_ids)
                rows_of_map = defaultdict(list)
                for map_id, row in messages_of_maps(db, on_the_app):
                    rows_of_map[map_id].append(row)
                keywords = keyword_of_maps(db, on_the_app)
            except SQLAlchemyError as error:
                logger.error(f"Fetch the bots of {len(map_ids)} map(s) for the app failed with: '{error}'")
                raise StoreUnavailable

            bots = {map_id: _app_bot(rows, keywords.get(map_id)) for map_id, rows in rows_of_map.items()}

        return {map_id: bot for map_id, bot in bots.items() if bot is not None}
