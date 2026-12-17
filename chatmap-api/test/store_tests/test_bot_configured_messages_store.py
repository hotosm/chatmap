from datetime import datetime

from bot.configured_messages import BotMaxAttemptsMessages, BotMessage as DomainBotMessage, BotStep
from db import Map
from store.bot_configured_messages_store import BotConfiguredMessagesStore, BotMessage

_DEVICE = "device-of-the-test"
_MAP_ID = "map-of-the-test"
_CREATED_AT = datetime(2026, 12, 1, 12, 0)


def _store_map(database_session, is_live=True, messages=()):
    database_session.add(Map(id=_MAP_ID, name="Plaza", owner_id=_DEVICE, is_live=is_live, created_at=_CREATED_AT,
                             updated_at=_CREATED_AT))
    database_session.flush()
    database_session.add_all(messages)
    database_session.commit()


async def test_the_messages_of_the_live_map_of_a_device_come_without_the_max_attempts_row(database_session):
    _store_map(database_session, messages=[
        BotMessage(id="start", map_id=_MAP_ID, bot_step=BotStep.START, content="Hi"),
        BotMessage(id="location", map_id=_MAP_ID, bot_step=BotStep.LOCATION, content="Share the location",
                   error_message="That is not a location"),
        BotMessage(id="question", map_id=_MAP_ID, bot_step=BotStep.SINGLE_CHOICE, position=0,
                   content="Condition?", error_message="Pick a number", options=["Good", "Bad"]),
        BotMessage(id="attempts", map_id=_MAP_ID, bot_step=BotStep.MAX_ATTEMPTS, content="Too many tries",
                   max_attempts_quantity=2, to_restart="Restart", to_cancel="Cancel"),
    ])

    result = await BotConfiguredMessagesStore.get_configured_messages_for(_DEVICE)

    assert result.max_attempts_messages == BotMaxAttemptsMessages(
        max_attempts_quantity=2, notify_message="Too many tries", to_restart="Restart", to_cancel="Cancel",
    )
    assert {message.id: message for message in result.messages} == {
        "start": DomainBotMessage(id="start", bot_step=BotStep.START, prompt="Hi", error_message="", options=[]),
        "location": DomainBotMessage(id="location", bot_step=BotStep.LOCATION, prompt="Share the location",
                                     error_message="That is not a location", options=[]),
        "question": DomainBotMessage(id="question", bot_step=BotStep.SINGLE_CHOICE, prompt="Condition?",
                                     error_message="Pick a number", options=["Good", "Bad"]),
    }


async def test_a_max_attempts_row_without_values_reads_three_attempts_and_empty_answers(database_session):
    _store_map(database_session, messages=[
        BotMessage(id="attempts", map_id=_MAP_ID, bot_step=BotStep.MAX_ATTEMPTS, content="Too many tries"),
    ])

    result = await BotConfiguredMessagesStore.get_configured_messages_for(_DEVICE)

    assert result.max_attempts_messages == BotMaxAttemptsMessages(
        max_attempts_quantity=3, notify_message="Too many tries", to_restart="", to_cancel="",
    )


async def test_a_map_without_a_max_attempts_row_has_no_max_attempts_messages(database_session):
    _store_map(database_session, messages=[
        BotMessage(id="start", map_id=_MAP_ID, bot_step=BotStep.START, content="Hi"),
    ])

    result = await BotConfiguredMessagesStore.get_configured_messages_for(_DEVICE)

    assert result.max_attempts_messages is None


async def test_the_messages_of_a_map_that_is_not_live_are_not_read(database_session):
    _store_map(database_session, is_live=False, messages=[
        BotMessage(id="start", map_id=_MAP_ID, bot_step=BotStep.START, content="Hi"),
    ])

    result = await BotConfiguredMessagesStore.get_configured_messages_for(_DEVICE)

    assert result.messages == []
    assert result.max_attempts_messages is None
