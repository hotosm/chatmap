from datetime import datetime, timedelta
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import SQLAlchemyError

from bot.configured_messages import BotStep
from db import Map
from results.error import InvalidBotSetup, MapNotFound, NotAuthorized, StoreUnavailable
from store.bot_configured_messages_store import BotMessage
from store.bot_configuration_store import BotConfiguration
from store.bot_setup.model import (
    AppBot, AppBotMaxAttempts, AppBotQuestion, AppBotStep, BotChannel, Channel, MaxAttempts, QuestionKind, Setup,
    SetupMessage, Template,
)
from store.bot_setup.repository import works_on_whatsapp
from store.bot_setup.store import BotSetupStore, bot_active_after_unlinking

_STORE = "store.bot_setup.store"
_OWNER_ID = "owner-of-the-test"
_MAP_ID = "map-of-the-test"
_FIRST_CREATED_AT = datetime(2026, 12, 1, 12, 0)

_COMPLETE_MAX_ATTEMPTS = MaxAttempts(
    max_attempts_quantity=3, notify_message="Too many tries", to_restart="Restart", to_cancel="Cancel",
)


def _complete_bot_rows(map_id=_MAP_ID, with_question=True):
    rows = [
        BotMessage(id=f"{map_id}-start", bot_configuration_id=f"{map_id}-config", bot_step=BotStep.START,
                   content="Hi, I'm the ChatMap bot"),
        BotMessage(id=f"{map_id}-location", bot_configuration_id=f"{map_id}-config", bot_step=BotStep.LOCATION,
                   content="Share the location", error_message="That is not a location"),
        BotMessage(id=f"{map_id}-media", bot_configuration_id=f"{map_id}-config", bot_step=BotStep.MEDIA,
                   content="Send the content", error_message="That is not a photo"),
        BotMessage(id=f"{map_id}-end", bot_configuration_id=f"{map_id}-config", bot_step=BotStep.END,
                   content="Done, it is on the map"),
        BotMessage(id=f"{map_id}-attempts", bot_configuration_id=f"{map_id}-config", bot_step=BotStep.MAX_ATTEMPTS,
                   content="Too many tries", max_attempts_quantity=3, to_restart="Restart", to_cancel="Cancel"),
    ]
    question = BotMessage(id=f"{map_id}-question", bot_configuration_id=f"{map_id}-config",
                          bot_step=BotStep.SINGLE_CHOICE, position=0,
                          content="Condition?", error_message="Pick a number", options=["Good", "Bad"])

    return rows + [question] if with_question else rows


def _store_map(database_session, map_id=_MAP_ID, owner_id=_OWNER_ID, name="Plaza", is_live=True, bot_active=False,
               created_at=_FIRST_CREATED_AT, channels=(), messages=(), keyword=None):
    database_session.add(Map(id=map_id, name=name, owner_id=owner_id, is_live=is_live, bot_active=bot_active,
                             created_at=created_at, updated_at=created_at))
    database_session.flush()
    database_session.add(BotConfiguration(id=f"{map_id}-config", map_id=map_id, keyword=keyword))
    database_session.flush()
    database_session.add_all([BotChannel(map_id=map_id, channel=channel) for channel in channels])
    database_session.add_all(messages)
    database_session.commit()


def _setup_message(bot_step, prompt, error_message=None, position=None, options=()):
    return SetupMessage(id=None, bot_step=bot_step, position=position, prompt=prompt, error_message=error_message,
                        options=list(options))


def _complete_steps():
    return [
        _setup_message(BotStep.START, "Hi, I'm the ChatMap bot"),
        _setup_message(BotStep.LOCATION, "Share the location", "That is not a location"),
        _setup_message(BotStep.MEDIA, "Send the content", "That is not a photo"),
        _setup_message(BotStep.END, "Done, it is on the map"),
    ]


def _complete_setup(bot_active=True, channels=frozenset({Channel.APP}), keyword="echo"):
    question = _setup_message(BotStep.SINGLE_CHOICE, "Condition?", "Pick a number", position=0,
                              options=["Good", "Bad"])

    return Setup(bot_active=bot_active, channels=channels, keyword=keyword,
                 messages=_complete_steps() + [question],
                 max_attempts_messages=_COMPLETE_MAX_ATTEMPTS)


def _prompts_by_step(map_setup):
    return {message.bot_step: message.prompt for message in map_setup.setup.messages}


def _database_that_fails():
    session = MagicMock()
    session.execute.side_effect = SQLAlchemyError("boom")
    scope = MagicMock()
    scope.return_value.__enter__.return_value = session
    scope.return_value.__exit__.return_value = False
    return session, patch(f"{_STORE}.session_scope", scope)


@pytest.mark.usefixtures("database_session")
async def test_setup_of_rejects_a_map_that_does_not_exist():
    with pytest.raises(MapNotFound):
        await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)


async def test_setup_of_rejects_someone_who_does_not_own_the_map(database_session):
    _store_map(database_session, owner_id="someone-else")

    with pytest.raises(NotAuthorized):
        await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)


async def test_setup_of_returns_the_messages_the_max_attempts_and_the_channels(database_session):
    _store_map(database_session, bot_active=True, channels={Channel.WHATSAPP, Channel.APP},
               messages=_complete_bot_rows(), keyword="echo")

    result = await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)

    assert result.is_live is True
    assert result.setup.bot_active is True
    assert result.setup.channels == {Channel.WHATSAPP, Channel.APP}
    assert {message.bot_step: message for message in result.setup.messages} == {
        BotStep.START: SetupMessage(id=f"{_MAP_ID}-start", bot_step=BotStep.START, position=None,
                                    prompt="Hi, I'm the ChatMap bot", error_message=None, options=[]),
        BotStep.LOCATION: SetupMessage(id=f"{_MAP_ID}-location", bot_step=BotStep.LOCATION, position=None,
                                       prompt="Share the location", error_message="That is not a location",
                                       options=[]),
        BotStep.MEDIA: SetupMessage(id=f"{_MAP_ID}-media", bot_step=BotStep.MEDIA, position=None,
                                    prompt="Send the content", error_message="That is not a photo", options=[]),
        BotStep.END: SetupMessage(id=f"{_MAP_ID}-end", bot_step=BotStep.END, position=None,
                                  prompt="Done, it is on the map", error_message=None, options=[]),
        BotStep.SINGLE_CHOICE: SetupMessage(id=f"{_MAP_ID}-question", bot_step=BotStep.SINGLE_CHOICE, position=0,
                                            prompt="Condition?", error_message="Pick a number",
                                            options=["Good", "Bad"]),
    }
    assert result.setup.max_attempts_messages == MaxAttempts(
        id=f"{_MAP_ID}-attempts", max_attempts_quantity=3, notify_message="Too many tries", to_restart="Restart",
        to_cancel="Cancel",
    )
    assert result.setup.keyword == "echo"


async def test_setup_of_a_map_without_messages_returns_none_and_the_default_max_attempts(database_session):
    _store_map(database_session)

    result = await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)

    assert result.setup.messages == []
    assert result.setup.max_attempts_messages == MaxAttempts()
    assert result.setup.keyword is None


async def test_setup_of_a_max_attempts_row_without_values_reads_three_attempts_and_empty_answers(database_session):
    attempts_without_values = BotMessage(id="attempts", bot_configuration_id=f"{_MAP_ID}-config",
                                         bot_step=BotStep.MAX_ATTEMPTS, content="Too many tries")
    _store_map(database_session, messages=[attempts_without_values])

    result = await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)

    assert result.setup.max_attempts_messages == MaxAttempts(
        id="attempts", max_attempts_quantity=3, notify_message="Too many tries", to_restart="", to_cancel="",
    )


@pytest.mark.parametrize("stored, is_live, expected", [
    (set(), True, {Channel.WHATSAPP}),
    (set(), False, {Channel.APP}),
    ({Channel.WHATSAPP}, False, {Channel.APP}),
    ({Channel.WHATSAPP, Channel.APP}, False, {Channel.APP}),
    ({Channel.APP}, True, {Channel.APP}),
])
async def test_setup_of_shows_the_effective_channels_or_the_app_when_none_is_left(database_session, stored, is_live,
                                                                                  expected):
    _store_map(database_session, is_live=is_live, channels=stored)

    result = await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)

    assert result.setup.channels == expected


async def test_setup_of_reports_the_store_unavailable_when_the_database_fails():
    _, failing_database = _database_that_fails()

    with failing_database, pytest.raises(StoreUnavailable):
        await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)


async def test_save_stores_the_messages_the_channels_and_the_switch(database_session):
    _store_map(database_session)

    saved = await BotSetupStore.save(_MAP_ID, _OWNER_ID, _complete_setup())
    read_back = await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)

    for result in (saved, read_back):
        assert result.setup.bot_active is True
        assert result.setup.channels == {Channel.APP}
        assert result.setup.keyword == "echo"
        assert _prompts_by_step(result) == {
            BotStep.START: "Hi, I'm the ChatMap bot",
            BotStep.LOCATION: "Share the location",
            BotStep.MEDIA: "Send the content",
            BotStep.END: "Done, it is on the map",
            BotStep.SINGLE_CHOICE: "Condition?",
        }
        assert result.setup.max_attempts_messages.notify_message == "Too many tries"


async def test_save_replaces_what_the_map_had_before(database_session):
    _store_map(database_session, bot_active=True, channels={Channel.WHATSAPP}, messages=_complete_bot_rows())
    without_question = Setup(bot_active=False, channels=frozenset({Channel.APP}), messages=_complete_steps(),
                             max_attempts_messages=_COMPLETE_MAX_ATTEMPTS)

    await BotSetupStore.save(_MAP_ID, _OWNER_ID, without_question)
    result = await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)

    assert result.setup.bot_active is False
    assert result.setup.channels == {Channel.APP}
    assert BotStep.SINGLE_CHOICE not in _prompts_by_step(result)


async def test_save_updates_the_keyword_of_a_map_that_already_had_one(database_session):
    _store_map(database_session, keyword="old")

    saved = await BotSetupStore.save(_MAP_ID, _OWNER_ID, _complete_setup(keyword="new"))
    read_back = await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)

    assert saved.setup.keyword == "new"
    assert read_back.setup.keyword == "new"


async def test_save_stores_a_blank_keyword_as_none(database_session):
    _store_map(database_session)

    saved = await BotSetupStore.save(_MAP_ID, _OWNER_ID, _complete_setup(bot_active=False, keyword="  "))

    assert saved.setup.keyword is None


async def test_save_rejects_turning_the_bot_on_without_a_keyword(database_session):
    _store_map(database_session)

    with pytest.raises(InvalidBotSetup) as raised:
        await BotSetupStore.save(_MAP_ID, _OWNER_ID, _complete_setup(keyword=None))

    assert raised.value.reason == "the bot cannot be enabled without a keyword"
    assert (await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)).setup.messages == []


async def test_save_rejects_someone_who_does_not_own_the_map_without_writing(database_session):
    _store_map(database_session, owner_id="someone-else")

    with pytest.raises(NotAuthorized):
        await BotSetupStore.save(_MAP_ID, _OWNER_ID, _complete_setup())

    assert (await BotSetupStore.setup_of(_MAP_ID, "someone-else")).setup.messages == []


async def test_save_rejects_a_setup_that_breaks_a_rule_without_writing(database_session):
    _store_map(database_session)
    question_without_text = _setup_message(BotStep.FREE_TEXT, " ", "Send a text")
    setup = Setup(bot_active=False, channels=frozenset({Channel.APP}), messages=[question_without_text],
                  max_attempts_messages=MaxAttempts())

    with pytest.raises(InvalidBotSetup) as raised:
        await BotSetupStore.save(_MAP_ID, _OWNER_ID, setup)

    assert raised.value.reason == "every survey question needs its question text"
    assert (await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)).setup.messages == []


async def test_save_rejects_whatsapp_on_a_map_that_is_not_linked(database_session):
    _store_map(database_session, is_live=False)

    with pytest.raises(InvalidBotSetup) as raised:
        await BotSetupStore.save(_MAP_ID, _OWNER_ID, _complete_setup(channels=frozenset({Channel.WHATSAPP,
                                                                                         Channel.APP})))

    assert raised.value.reason == "WhatsApp can only be a channel of a map linked to it"
    assert (await BotSetupStore.setup_of(_MAP_ID, _OWNER_ID)).setup.messages == []


async def test_save_rolls_back_and_reports_the_store_unavailable_when_the_database_fails():
    session, failing_database = _database_that_fails()

    with failing_database, pytest.raises(StoreUnavailable):
        await BotSetupStore.save(_MAP_ID, _OWNER_ID, _complete_setup())

    session.rollback.assert_called_once()
    session.commit.assert_not_called()


@pytest.mark.usefixtures("database_session")
async def test_templates_of_an_owner_without_maps_is_empty():
    assert await BotSetupStore.templates_of(_OWNER_ID) == []


async def test_templates_of_keeps_the_maps_whose_bot_could_be_turned_on_with_its_own_channels(database_session):
    _store_map(database_session, "empty", name="Nothing configured", created_at=_FIRST_CREATED_AT)
    _store_map(database_session, "incomplete", name="App with only a start", channels={Channel.APP},
               created_at=_FIRST_CREATED_AT + timedelta(days=1),
               messages=[BotMessage(id="incomplete-start", bot_configuration_id="incomplete-config",
                                    bot_step=BotStep.START, content="Hi")])
    _store_map(database_session, "app", name="Only the app", channels={Channel.APP}, keyword="echo",
               created_at=_FIRST_CREATED_AT + timedelta(days=2), messages=_complete_bot_rows("app"))
    _store_map(database_session, "whatsapp", name="Only WhatsApp, no rows", keyword="echo",
               created_at=_FIRST_CREATED_AT + timedelta(days=3), messages=_complete_bot_rows("whatsapp"))

    result = await BotSetupStore.templates_of(_OWNER_ID)

    assert result == [Template(id="whatsapp", name="Only WhatsApp, no rows"), Template(id="app", name="Only the app")]


async def test_templates_of_leaves_out_a_map_whose_bot_could_not_be_turned_on_without_a_keyword(database_session):
    _store_map(database_session, "no-keyword", name="App with a complete bot but no keyword", channels={Channel.APP},
               created_at=_FIRST_CREATED_AT, messages=_complete_bot_rows("no-keyword"))

    assert await BotSetupStore.templates_of(_OWNER_ID) == []


async def test_templates_of_leaves_out_the_maps_of_other_owners(database_session):
    _store_map(database_session, "of-someone-else", owner_id="someone-else",
               messages=_complete_bot_rows("of-someone-else"))

    assert await BotSetupStore.templates_of(_OWNER_ID) == []


async def test_templates_of_reports_the_store_unavailable_when_the_database_fails():
    _, failing_database = _database_that_fails()

    with failing_database, pytest.raises(StoreUnavailable):
        await BotSetupStore.templates_of(_OWNER_ID)


def test_a_bot_that_was_off_stays_off_after_unlinking(database_session):
    _store_map(database_session, channels={Channel.APP}, messages=_complete_bot_rows())

    assert bot_active_after_unlinking(database_session, _MAP_ID, False) is False


@pytest.mark.parametrize("channels, with_question, expected", [
    ({Channel.APP}, True, True),
    ({Channel.APP}, False, True),
    ({Channel.WHATSAPP, Channel.APP}, True, True),
    ({Channel.WHATSAPP}, True, False),
    (set(), True, False),
])
def test_a_bot_that_was_on_stays_on_after_unlinking_only_if_it_works_on_the_app(database_session, channels,
                                                                                with_question, expected):
    _store_map(database_session, bot_active=True, channels=channels,
               messages=_complete_bot_rows(with_question=with_question))

    assert bot_active_after_unlinking(database_session, _MAP_ID, True) is expected


def _question_row(map_id, question_id, position: int | None, kind=BotStep.SINGLE_CHOICE, prompt="Condition?",
                  error_message: str | None = "Pick a number", options=("Good", "Bad")):
    return BotMessage(id=question_id, bot_configuration_id=f"{map_id}-config", bot_step=kind, position=position,
                      content=prompt, error_message=error_message, options=list(options))


def _complete_app_bot_map(database_session, map_id=_MAP_ID, **overrides):
    _store_map(database_session, map_id, bot_active=True, channels={Channel.APP}, keyword="echo",
               messages=_complete_bot_rows(map_id, with_question=False), **overrides)


async def test_app_bots_gives_the_complete_bot_of_a_map_with_the_bot_on_the_app_with_its_questions_in_order(
        database_session):
    questions_stored_out_of_order = [
        _question_row(_MAP_ID, "q-text", 1, BotStep.FREE_TEXT, "Any comment?", "Send a text", options=()),
        _question_row(_MAP_ID, "q-choice", 0),
    ]
    _store_map(database_session, bot_active=True, channels={Channel.APP}, keyword="echo",
               messages=_complete_bot_rows(with_question=False) + questions_stored_out_of_order)

    result = await BotSetupStore.app_bots([_MAP_ID])

    assert result == {
        _MAP_ID: AppBot(
            start="Hi, I'm the ChatMap bot",
            location=AppBotStep(prompt="Share the location", error_message="That is not a location"),
            media=AppBotStep(prompt="Send the content", error_message="That is not a photo"),
            end="Done, it is on the map",
            max_attempts=AppBotMaxAttempts(
                max_attempts_quantity=3, notify_message="Too many tries", to_restart="Restart", to_cancel="Cancel",
            ),
            survey_questions=[
                AppBotQuestion(id="q-choice", kind=QuestionKind.SINGLE_CHOICE, prompt="Condition?",
                               error_message="Pick a number", options=["Good", "Bad"]),
                AppBotQuestion(id="q-text", kind=QuestionKind.FREE_TEXT, prompt="Any comment?",
                               error_message="Send a text", options=[]),
            ],
        ),
    }


async def test_app_bots_asks_a_question_without_a_position_first_as_the_bot_does_on_whatsapp(database_session):
    _store_map(database_session, bot_active=True, channels={Channel.APP}, keyword="echo",
               messages=_complete_bot_rows(with_question=False) + [
                   _question_row(_MAP_ID, "q-with-position", 0),
                   _question_row(_MAP_ID, "q-without-position", None),
               ])

    result = await BotSetupStore.app_bots([_MAP_ID])

    assert [question.id for question in result[_MAP_ID].survey_questions] == ["q-without-position", "q-with-position"]


async def test_app_bots_gives_a_bot_without_questions_with_an_empty_survey(database_session):
    _complete_app_bot_map(database_session)

    result = await BotSetupStore.app_bots([_MAP_ID])

    assert result[_MAP_ID].survey_questions == []


async def test_app_bots_gives_the_bot_of_a_map_that_also_works_on_whatsapp(database_session):
    _store_map(database_session, bot_active=True, channels={Channel.WHATSAPP, Channel.APP}, keyword="echo",
               messages=_complete_bot_rows())

    assert list(await BotSetupStore.app_bots([_MAP_ID])) == [_MAP_ID]


@pytest.mark.parametrize("bot_active, channels", [
    (False, {Channel.APP}),
    (True, {Channel.WHATSAPP}),
    (True, set()),
])
async def test_app_bots_leaves_out_a_bot_that_is_off_or_does_not_work_on_the_app(database_session, bot_active,
                                                                                 channels):
    _store_map(database_session, bot_active=bot_active, channels=channels, messages=_complete_bot_rows())

    assert await BotSetupStore.app_bots([_MAP_ID]) == {}


async def test_app_bots_leaves_out_a_bot_without_a_keyword(database_session):
    _store_map(database_session, bot_active=True, channels={Channel.APP}, keyword=None,
               messages=_complete_bot_rows())

    assert await BotSetupStore.app_bots([_MAP_ID]) == {}


@pytest.mark.parametrize("missing", [BotStep.START, BotStep.LOCATION, BotStep.MEDIA, BotStep.END,
                                     BotStep.MAX_ATTEMPTS])
async def test_app_bots_leaves_out_a_bot_without_one_of_its_messages(database_session, missing):
    messages = [row for row in _complete_bot_rows() if row.bot_step != missing]
    _store_map(database_session, bot_active=True, channels={Channel.APP}, messages=messages)

    assert await BotSetupStore.app_bots([_MAP_ID]) == {}


async def test_app_bots_leaves_out_a_bot_with_a_question_without_its_incorrect_answer_message(database_session):
    question_without_error = _question_row(_MAP_ID, "q-1", 0, error_message=None)
    _store_map(database_session, bot_active=True, channels={Channel.APP},
               messages=_complete_bot_rows(with_question=False) + [question_without_error])

    assert await BotSetupStore.app_bots([_MAP_ID]) == {}


async def test_app_bots_gives_only_the_bots_of_the_maps_it_is_asked_for_that_qualify(database_session):
    _complete_app_bot_map(database_session, "map-asked-with-bot")
    _store_map(database_session, "map-asked-with-the-bot-off", bot_active=False, channels={Channel.APP},
               messages=_complete_bot_rows("map-asked-with-the-bot-off"))
    _complete_app_bot_map(database_session, "map-asked-with-another-bot")
    _complete_app_bot_map(database_session, "map-not-asked")

    result = await BotSetupStore.app_bots(
        ["map-asked-with-bot", "map-asked-with-the-bot-off", "map-asked-with-another-bot", "map-that-does-not-exist"],
    )

    assert set(result) == {"map-asked-with-bot", "map-asked-with-another-bot"}


@pytest.mark.usefixtures("database_session")
async def test_app_bots_gives_none_when_asked_for_no_maps():
    assert await BotSetupStore.app_bots([]) == {}


async def test_app_bots_reports_the_store_unavailable_when_the_database_fails():
    _, failing_database = _database_that_fails()

    with failing_database, pytest.raises(StoreUnavailable):
        await BotSetupStore.app_bots([_MAP_ID])


def test_works_on_whatsapp_takes_the_whatsapp_channel_or_no_channels_at_all():
    sql = str(works_on_whatsapp().compile(dialect=postgresql.dialect()))

    assert sql.count("EXISTS") == 2
    assert "NOT (EXISTS" in sql
