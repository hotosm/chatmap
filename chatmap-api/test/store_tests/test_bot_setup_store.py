from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import SQLAlchemyError

from bot.configured_messages import BotStep
from results.error import InvalidBotSetup, MapNotFound, NotAuthorized, StoreUnavailable
from store.bot_configured_messages_store import BotMessage
from store.bot_setup.model import Channel, MaxAttempts, Setup, SetupMessage, SurveyQuestion, Template
from store.bot_setup.repository import app_survey_questions, works_on_whatsapp
from store.bot_setup.store import BotSetupStore, bot_active_after_unlinking

_STORE = "store.bot_setup.store"


def _state(owner_id="user-1", is_live=True, bot_active=False):
    return SimpleNamespace(owner_id=owner_id, is_live=is_live, bot_active=bot_active)


def _row(bot_step, item_id="item-1", bot_configuration_id="config-1", position=None, prompt="a message",
         error_message=None, options=None, max_attempts_quantity=None, to_restart=None, to_cancel=None):
    return BotMessage(
        id=item_id, bot_configuration_id=bot_configuration_id, bot_step=bot_step, position=position,
        content=prompt, error_message=error_message, options=options or [],
        max_attempts_quantity=max_attempts_quantity, to_restart=to_restart, to_cancel=to_cancel,
    )


def _survey_row(kind, item_id, map_id, prompt, options=()):
    """A row as the app survey query returns it."""
    return SimpleNamespace(id=item_id, map_id=map_id, kind=kind, prompt=prompt, options=list(options))


def _whatsapp_rows():
    """The stored messages of a bot complete for WhatsApp, with one question."""
    return [
        _row(BotStep.START, "s"),
        _row(BotStep.LOCATION, "l", error_message="That is not a location"),
        _row(BotStep.MEDIA, "m", error_message="That is not a photo"),
        _row(BotStep.END, "e"),
        _row(BotStep.SINGLE_CHOICE, "q", position=0, prompt="Condition?", error_message="Pick a number",
             options=["Good", "Bad"]),
        _row(BotStep.MAX_ATTEMPTS, "a", prompt="Too many tries", max_attempts_quantity=3,
             to_restart="Restart", to_cancel="Cancel"),
    ]


def _app_rows():
    return [_row(BotStep.FREE_TEXT, "q", position=0, prompt="Any comment?")]


def _patch_scope(db=None):
    scope = MagicMock()
    scope.return_value.__enter__.return_value = db or MagicMock()
    scope.return_value.__exit__.return_value = False
    return patch(f"{_STORE}.session_scope", scope)


def _patch(name, **kwargs):
    return patch(f"{_STORE}.{name}", MagicMock(**kwargs))


def _setup(bot_active=True, channels=frozenset({Channel.APP}), messages=None, max_attempts_messages=None,
           keyword=None):
    return Setup(
        bot_active=bot_active,
        channels=channels,
        keyword=keyword,
        messages=messages if messages is not None else [
            SetupMessage(id=None, bot_step=BotStep.FREE_TEXT, position=0, prompt="Any comment?", error_message=None,
                         options=[]),
        ],
        max_attempts_messages=max_attempts_messages or MaxAttempts(),
    )


# ---- setup_of ----

async def test_setup_of_rejects_a_map_that_does_not_exist():
    with _patch_scope(), _patch("map_state", return_value=None):
        with pytest.raises(MapNotFound):
            await BotSetupStore.setup_of("map-1", "user-1")


async def test_setup_of_rejects_someone_who_does_not_own_the_map():
    with _patch_scope(), _patch("map_state", return_value=_state(owner_id="someone-else")):
        with pytest.raises(NotAuthorized):
            await BotSetupStore.setup_of("map-1", "user-1")


async def test_setup_of_returns_the_messages_the_max_attempts_and_the_channels():
    with _patch_scope(), _patch("map_state", return_value=_state(bot_active=True)), \
            _patch("stored_channels", return_value={Channel.WHATSAPP, Channel.APP}), \
            _patch("configuration_for_map", return_value=SimpleNamespace(id="config-1", keyword="echo")), \
            _patch("rows_of_config", return_value=_whatsapp_rows()):
        result = await BotSetupStore.setup_of("map-1", "user-1")

    assert result.is_live is True
    assert result.setup.bot_active is True
    assert result.setup.channels == {Channel.WHATSAPP, Channel.APP}
    assert [message.id for message in result.setup.messages] == ["s", "l", "m", "e", "q"]
    assert result.setup.messages[4] == SetupMessage(
        id="q", bot_step=BotStep.SINGLE_CHOICE, position=0, prompt="Condition?", error_message="Pick a number",
        options=["Good", "Bad"],
    )
    assert result.setup.max_attempts_messages == MaxAttempts(
        id="a", max_attempts_quantity=3, notify_message="Too many tries", to_restart="Restart", to_cancel="Cancel",
    )
    assert result.setup.keyword == "echo"


async def test_setup_of_a_map_without_max_attempts_row_returns_the_defaults():
    with _patch_scope(), _patch("map_state", return_value=_state()), _patch("stored_channels", return_value=set()), \
            _patch("configuration_for_map", return_value=None):
        result = await BotSetupStore.setup_of("map-1", "user-1")

    assert result.setup.messages == []
    assert result.setup.max_attempts_messages == MaxAttempts()


@pytest.mark.parametrize("stored, is_live, expected", [
    (set(), True, {Channel.WHATSAPP}),
    (set(), False, {Channel.APP}),
    ({Channel.WHATSAPP}, False, {Channel.APP}),
    ({Channel.WHATSAPP, Channel.APP}, False, {Channel.APP}),
    ({Channel.APP}, True, {Channel.APP}),
])
async def test_setup_of_shows_the_effective_channels_or_the_app_when_none_is_left(stored, is_live, expected):
    with _patch_scope(), _patch("map_state", return_value=_state(is_live=is_live)), \
            _patch("stored_channels", return_value=stored), _patch("configuration_for_map", return_value=None):
        result = await BotSetupStore.setup_of("map-1", "user-1")

    assert result.setup.channels == expected


async def test_setup_of_reports_the_store_unavailable_when_the_lookup_fails():
    with _patch_scope(), _patch("map_state", side_effect=SQLAlchemyError("boom")):
        with pytest.raises(StoreUnavailable):
            await BotSetupStore.setup_of("map-1", "user-1")


# ---- save ----

async def test_save_stores_the_messages_the_channels_and_the_switch_in_one_transaction():
    db = MagicMock()
    setup = _setup(max_attempts_messages=MaxAttempts(id="a", notify_message="Too many tries"), keyword="echo")

    with _patch_scope(db), _patch("map_state", return_value=_state(is_live=False)), \
            _patch("upsert_configuration", return_value=SimpleNamespace(id="config-1")) as upsert_configuration, \
            _patch("replace_messages") as replace_messages, _patch("replace_channels") as replace_channels, \
            _patch("set_bot_active") as set_bot_active, _patch("stored_channels", return_value={Channel.APP}), \
            _patch("configuration_for_map", return_value=SimpleNamespace(id="config-1", keyword="echo")), \
            _patch("rows_of_config", return_value=_app_rows()):
        result = await BotSetupStore.save("map-1", "user-1", setup)

    stored = replace_messages.call_args.args[2]
    assert upsert_configuration.call_args.args[2] == "echo"
    replace_messages.assert_called_once_with(db, "config-1", stored)
    assert stored[0] == {"id": None, "bot_step": BotStep.FREE_TEXT, "position": 0, "prompt": "Any comment?",
                         "error_message": None, "options": []}
    assert stored[1]["bot_step"] == BotStep.MAX_ATTEMPTS
    assert stored[1]["id"] == "a"
    assert stored[1]["prompt"] == "Too many tries"
    replace_channels.assert_called_once_with(db, "map-1", frozenset({Channel.APP}))
    set_bot_active.assert_called_once_with(db, "map-1", True)
    db.commit.assert_called_once()
    assert result.setup.bot_active is True
    assert result.setup.channels == {Channel.APP}
    assert result.setup.keyword == "echo"


async def test_save_rejects_someone_who_does_not_own_the_map_without_writing():
    with _patch_scope(), _patch("map_state", return_value=_state(owner_id="someone-else")), \
            _patch("replace_messages") as replace_messages:
        with pytest.raises(NotAuthorized):
            await BotSetupStore.save("map-1", "user-1", _setup())

    replace_messages.assert_not_called()


async def test_save_rejects_a_setup_that_breaks_a_rule_without_writing():
    with _patch_scope(), _patch("map_state", return_value=_state()), \
            _patch("replace_messages") as replace_messages:
        with pytest.raises(InvalidBotSetup) as raised:
            await BotSetupStore.save("map-1", "user-1", _setup(messages=[]))

    assert raised.value.reason == "the bot cannot be enabled on the app without survey questions"
    replace_messages.assert_not_called()


async def test_save_rejects_whatsapp_on_a_map_that_is_not_linked():
    setup = _setup(bot_active=False, channels=frozenset({Channel.WHATSAPP, Channel.APP}))

    with _patch_scope(), _patch("map_state", return_value=_state(is_live=False)), \
            _patch("replace_messages") as replace_messages:
        with pytest.raises(InvalidBotSetup) as raised:
            await BotSetupStore.save("map-1", "user-1", setup)

    assert raised.value.reason == "WhatsApp can only be a channel of a map linked to it"
    replace_messages.assert_not_called()


async def test_save_rolls_back_and_reports_the_store_unavailable_when_writing_fails():
    db = MagicMock()

    with _patch_scope(db), _patch("map_state", return_value=_state()), \
            _patch("replace_messages", side_effect=SQLAlchemyError("boom")):
        with pytest.raises(StoreUnavailable):
            await BotSetupStore.save("map-1", "user-1", _setup())

    db.rollback.assert_called_once()
    db.commit.assert_not_called()


# ---- templates_of ----

async def test_templates_of_an_owner_without_maps_is_empty():
    with _patch_scope(), _patch("owned_maps_newest_first", return_value=[]), \
            _patch("messages_of_maps") as messages_of_maps:
        assert await BotSetupStore.templates_of("user-1") == []

    messages_of_maps.assert_not_called()


async def test_templates_of_keeps_the_maps_whose_bot_could_be_turned_on_with_its_own_channels():
    maps = [
        SimpleNamespace(id="whatsapp", name="Only WhatsApp, no rows"),
        SimpleNamespace(id="app", name="Only the app"),
        SimpleNamespace(id="incomplete", name="App without questions"),
        SimpleNamespace(id="empty", name="Nothing configured"),
    ]
    messages = [("whatsapp", row) for row in _whatsapp_rows()] + [("app", row) for row in _app_rows()]
    channels = [("app", Channel.APP), ("incomplete", Channel.APP)]
    keywords = {"whatsapp": "echo"}

    with _patch_scope(), _patch("owned_maps_newest_first", return_value=maps), \
            _patch("messages_of_maps", return_value=messages), _patch("channels_of_maps", return_value=channels), \
            _patch("keyword_of_maps", return_value=keywords):
        result = await BotSetupStore.templates_of("user-1")

    assert result == [Template(id="whatsapp", name="Only WhatsApp, no rows"), Template(id="app", name="Only the app")]


async def test_templates_of_reports_the_store_unavailable_when_the_lookup_fails():
    with _patch_scope(), _patch("owned_maps_newest_first", side_effect=SQLAlchemyError("boom")):
        with pytest.raises(StoreUnavailable):
            await BotSetupStore.templates_of("user-1")


# ---- app_surveys ----

async def test_app_surveys_without_maps_does_not_touch_the_database():
    with patch(f"{_STORE}.session_scope") as session_scope:
        assert await BotSetupStore.app_surveys([]) == {}

    session_scope.assert_not_called()


async def test_app_surveys_groups_the_questions_by_map_in_order():
    rows = [
        _survey_row(BotStep.SINGLE_CHOICE, "q-1", "map-1", prompt="Condition?", options=["Good", "Bad"]),
        _survey_row(BotStep.FREE_TEXT, "q-2", "map-1", prompt="Any comment?"),
        _survey_row(BotStep.FREE_TEXT, "q-3", "map-2", prompt="Who lives there?"),
    ]

    with _patch_scope(), _patch("app_survey_questions", return_value=rows):
        result = await BotSetupStore.app_surveys(["map-1", "map-2", "map-3"])

    assert result == {
        "map-1": [
            SurveyQuestion(id="q-1", kind=BotStep.SINGLE_CHOICE, prompt="Condition?", options=["Good", "Bad"]),
            SurveyQuestion(id="q-2", kind=BotStep.FREE_TEXT, prompt="Any comment?", options=[]),
        ],
        "map-2": [SurveyQuestion(id="q-3", kind=BotStep.FREE_TEXT, prompt="Who lives there?", options=[])],
    }


async def test_app_surveys_reports_the_store_unavailable_when_the_lookup_fails():
    with _patch_scope(), _patch("app_survey_questions", side_effect=SQLAlchemyError("boom")):
        with pytest.raises(StoreUnavailable):
            await BotSetupStore.app_surveys(["map-1"])


def test_the_app_survey_only_takes_questions_of_maps_with_the_bot_on_and_the_app_channel():
    db = MagicMock()

    app_survey_questions(db, ["map-1"])

    sql = str(db.execute.call_args.args[0].compile(dialect=postgresql.dialect()))
    assert "JOIN bot_channels" in sql
    assert "bot_channels.channel = %(channel_1)s" in sql
    assert "maps.bot_active" in sql
    assert "bot_configured_messages.bot_step IN" in sql


def test_works_on_whatsapp_takes_the_whatsapp_channel_or_no_channels_at_all():
    sql = str(works_on_whatsapp().compile(dialect=postgresql.dialect()))

    assert sql.count("EXISTS") == 2
    assert "NOT (EXISTS" in sql


# ---- unlinking ----

def test_a_bot_that_was_off_stays_off_after_unlinking():
    db = MagicMock()

    assert bot_active_after_unlinking(db, "map-1", False) is False
    db.execute.assert_not_called()


@pytest.mark.parametrize("stored, question_count, expected", [
    ({Channel.APP}, 2, True),
    ({Channel.WHATSAPP}, 2, False),
    ({Channel.APP}, 0, False),
])
def test_a_bot_that_was_on_stays_on_after_unlinking_if_the_app_has_something_to_ask(stored, question_count, expected):
    with _patch("stored_channels", return_value=stored), _patch("survey_question_count", return_value=question_count):
        assert bot_active_after_unlinking(MagicMock(), "map-1", True) is expected
