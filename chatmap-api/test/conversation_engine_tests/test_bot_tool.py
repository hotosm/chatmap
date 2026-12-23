import base64
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

import pytest
from Crypto.Cipher import AES
from Crypto.Random import get_random_bytes

from bot.configured_messages import BotConfiguredMessages, BotMaxAttemptsMessages, BotMessage, BotStep
from bot.flows.flow import BotFlowContext
from bot.flows.first_time_mapping.flow import FirstTimeMappingFlow, FirstTimeMappingState
from conversation_engine.conversation import Conversation, ConversationKey
from conversation_engine.event import Event, EventName
from conversation_engine.tool import BotTool
from results.error import BotMessagesNotConfigured, BotNotConfigured
from settings import CHATMAP_ENC_KEY
from store.bot_configuration_store import BotConfiguration, BotConfigurationStore
from store.bot_configured_messages_store import BotConfiguredMessagesStore
from store.bot_consumed_messages_store import BotConsumedMessagesStore
from store.bot_state_store import BotStateStore
from store.message_to_send_store import MessageToSendStore
from store.survey_responses_store import SurveyResponsesStore

KEYWORD = "TREE"


def _encrypt(plaintext: str) -> str:
    key = CHATMAP_ENC_KEY.encode("utf-8")
    nonce = get_random_bytes(12)
    cipher = AES.new(key, AES.MODE_GCM, nonce=nonce)
    ciphertext, tag = cipher.encrypt_and_digest(plaintext.encode("utf-8"))
    return base64.b64encode(nonce + ciphertext + tag).decode("utf-8")


def _message(text="", sender="device-1", sender_enc="user-enc-1", chat="chat-1"):
    class _Message:
        pass

    m = _Message()
    m.id = "msg-1"
    m.text = text
    m.sender = sender
    m.sender_enc = sender_enc
    m.chat = chat
    return m


def _event(name=EventName.USER_SEND_TEXT, occurred_at=None):
    return Event(name=name, occurred_at=occurred_at or datetime(2026, 8, 9, 21, 7, 41, tzinfo=timezone.utc))


def _conversation():
    return BotConfiguredMessages(
        max_attempts_messages=BotMaxAttemptsMessages(
            max_attempts_quantity=3,
            notify_message="Too many tries",
            to_restart="restart",
            to_cancel="cancel",
        ),
        messages=[
            BotMessage(id="start-1", bot_step=BotStep.START, prompt="Hi", error_message=""),
            BotMessage(id="location-1", bot_step=BotStep.LOCATION, prompt="Location", error_message="Bad"),
        ],
    )


def _bot_conversation():
    return Conversation(key=ConversationKey(sender="device-1", chat="chat-1"))


def _configuration(keyword=KEYWORD, id="config-1", map_id="map-1"):
    return BotConfiguration(id=id, map_id=map_id, keyword=keyword)


def _fake_flow(state=FirstTimeMappingState.IDLE):
    flow = AsyncMock()
    flow.state = state
    return flow


def _make_bot_tool(
        bot_state_store=None,
        message_to_send_store=None,
        bot_consumed_messages_store=None,
        survey_responses_store=None,
        bot_configured_messages_store=None,
        bot_configuration_store=None):
    if bot_configuration_store is None:
        bot_configuration_store = AsyncMock(spec=BotConfigurationStore)
        bot_configuration_store.get_configuration_for.return_value = _configuration()

    return BotTool(
        bot_state_store=bot_state_store or AsyncMock(spec=BotStateStore),
        message_to_send_store=message_to_send_store or AsyncMock(spec=MessageToSendStore),
        bot_consumed_messages_store=bot_consumed_messages_store or AsyncMock(spec=BotConsumedMessagesStore),
        survey_responses_store=survey_responses_store or AsyncMock(spec=SurveyResponsesStore),
        bot_configured_messages_store=bot_configured_messages_store or AsyncMock(spec=BotConfiguredMessagesStore),
        bot_configuration_store=bot_configuration_store,
    )


@pytest.fixture(autouse=True)
def _stub_live_map_id():
    """
    get_live_map_id is a DB query, not part of what the tool under test does,
    so it is pinned to a fixed map and the session that wraps it never runs.
    """
    with patch("conversation_engine.tool.get_live_map_id", return_value="map-1"):
        yield


@pytest.mark.asyncio
async def test_call_decrypts_text_and_delegates_to_the_flow():
    plaintext = KEYWORD
    mock_create = AsyncMock(return_value=_fake_flow())

    bot_state_store = AsyncMock(spec=BotStateStore)
    bot_state_store.fetch_field.return_value = None
    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)
    bot_configured_messages_store.get_configured_messages_for.return_value = _conversation()

    bot_tool = _make_bot_tool(
        bot_state_store=bot_state_store,
        bot_configured_messages_store=bot_configured_messages_store,
    )

    with patch.object(FirstTimeMappingFlow, "create", mock_create):
        await bot_tool(
            event=_event(),
            message=_message(text=_encrypt(plaintext)),
            device="device-1",
            conversation=_bot_conversation(),
        )

    bot_configured_messages_store.get_configured_messages_for.assert_awaited_once_with(bot_configuration_id="config-1")

    mock_create.assert_awaited_once_with(
        bot_state_key="bot_state:first_time_mapping_flow:device-1chat-1",
        bot_state_store=bot_state_store,
        message_to_send_store=bot_tool.message_to_send_store,
        bot_consumed_messages_store=bot_tool.bot_consumed_messages_store,
        survey_responses_store=bot_tool.survey_responses_store,
    )
    bot_tool.message_to_send_store.send_message.assert_not_called()
    fake_flow = mock_create.return_value
    fake_flow.call.assert_awaited_once_with(
        current_event=EventName.USER_SEND_TEXT,
        context=BotFlowContext(
            state_key="bot_state:first_time_mapping_flow:device-1chat-1",
            recipient="user-enc-1",
            sender="device-1",
            answer=plaintext,
            message_id="msg-1",
            occurred_at=datetime(2026, 8, 9, 21, 7, 41, tzinfo=timezone.utc),
            point_id=None,
            map_id="map-1",
            configured_messages=bot_configured_messages_store.get_configured_messages_for.return_value,
        ),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("event_name", [
    EventName.USER_SEND_TEXT,
    EventName.USER_UPLOAD_PHOTO,
    EventName.USER_UPLOAD_VIDEO,
    EventName.USER_UPLOAD_AUDIO,
    EventName.USER_SEND_COORDINATES,
])
async def test_call_passes_the_saved_point_id_for_every_event(event_name):
    """
    The point id always comes from the state store: it is saved when the
    coordinates arrive, so it is there for the events that follow.
    """
    bot_state_store = AsyncMock(spec=BotStateStore)
    bot_state_store.fetch_field.return_value = "saved-point"
    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)
    bot_configured_messages_store.get_configured_messages_for.return_value = _conversation()

    bot_tool = _make_bot_tool(
        bot_state_store=bot_state_store,
        bot_configured_messages_store=bot_configured_messages_store,
    )

    fake_flow = _fake_flow()
    with patch.object(FirstTimeMappingFlow, "create", AsyncMock(return_value=fake_flow)):
        await bot_tool(
            event=_event(name=event_name),
            message=_message(text=_encrypt(KEYWORD)),
            device="device-1",
            conversation=_bot_conversation(),
        )

    bot_state_store.fetch_field.assert_awaited_once_with(
        bot_state_key="bot_state:first_time_mapping_flow:device-1chat-1",
        field="point_id",
    )
    fake_flow.call.assert_awaited_once()
    context = fake_flow.call.await_args.kwargs["context"]
    assert context.point_id == "saved-point"


@pytest.mark.asyncio
async def test_call_leaves_point_id_none_when_no_point_is_saved():
    bot_state_store = AsyncMock(spec=BotStateStore)
    bot_state_store.fetch_field.return_value = None
    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)
    bot_configured_messages_store.get_configured_messages_for.return_value = _conversation()

    bot_tool = _make_bot_tool(
        bot_state_store=bot_state_store,
        bot_configured_messages_store=bot_configured_messages_store,
    )

    fake_flow = _fake_flow()
    with patch.object(FirstTimeMappingFlow, "create", AsyncMock(return_value=fake_flow)):
        await bot_tool(
            event=_event(),
            message=_message(text=_encrypt(KEYWORD)),
            device="device-1",
            conversation=_bot_conversation(),
        )

    fake_flow.call.assert_awaited_once()
    context = fake_flow.call.await_args.kwargs["context"]
    assert context.point_id is None


@pytest.mark.asyncio
@pytest.mark.parametrize("text", ["hola", "TREE!", "TREES", "", "hello"])
async def test_a_message_that_is_not_the_keyword_does_not_start_the_conversation(text):
    """
    An idle bot only answers its activation keyword. Anything else is ignored:
    the flow is never called and nothing is sent.
    """
    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)
    bot_configured_messages_store.get_configured_messages_for.return_value = _conversation()

    bot_tool = _make_bot_tool(bot_configured_messages_store=bot_configured_messages_store)

    fake_flow = _fake_flow(state=FirstTimeMappingState.IDLE)
    with patch.object(FirstTimeMappingFlow, "create", AsyncMock(return_value=fake_flow)):
        await bot_tool(
            event=_event(),
            message=_message(text=_encrypt(text) if text else ""),
            device="device-1",
            conversation=_bot_conversation(),
        )

    fake_flow.call.assert_not_called()
    bot_tool.message_to_send_store.send_message.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("keyword", [KEYWORD, KEYWORD.lower(), KEYWORD.swapcase(), f" {KEYWORD} ", f"  {KEYWORD.lower()}  "])
async def test_the_keyword_starts_the_conversation(keyword):
    """
    The activation keyword is matched case-insensitively and ignoring
    surrounding whitespace.
    """
    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)
    bot_configured_messages_store.get_configured_messages_for.return_value = _conversation()

    bot_tool = _make_bot_tool(bot_configured_messages_store=bot_configured_messages_store)

    fake_flow = _fake_flow(state=FirstTimeMappingState.IDLE)
    with patch.object(FirstTimeMappingFlow, "create", AsyncMock(return_value=fake_flow)):
        await bot_tool(
            event=_event(),
            message=_message(text=_encrypt(keyword)),
            device="device-1",
            conversation=_bot_conversation(),
        )

    fake_flow.call.assert_awaited_once()


@pytest.mark.asyncio
async def test_a_message_during_an_active_conversation_reaches_the_flow_without_the_keyword():
    """
    The keyword gates the start only: once a conversation is in progress,
    every message belongs to the flow.
    """
    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)
    bot_configured_messages_store.get_configured_messages_for.return_value = _conversation()

    bot_tool = _make_bot_tool(bot_configured_messages_store=bot_configured_messages_store)

    fake_flow = _fake_flow(state=FirstTimeMappingState.WAITING_COORDINATES)
    with patch.object(FirstTimeMappingFlow, "create", AsyncMock(return_value=fake_flow)):
        await bot_tool(
            event=_event(),
            message=_message(text=_encrypt("hello")),
            device="device-1",
            conversation=_bot_conversation(),
        )

    fake_flow.call.assert_awaited_once()


@pytest.mark.asyncio
async def test_a_map_without_a_keyword_raises_bot_not_configured():
    """
    Without a keyword the bot can never be started, so it is treated as not
    configured: no messages are fetched and the flow is never called.
    """
    bot_configuration_store = AsyncMock(spec=BotConfigurationStore)
    bot_configuration_store.get_configuration_for.return_value = _configuration(keyword=None)

    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)

    bot_tool = _make_bot_tool(
        bot_configured_messages_store=bot_configured_messages_store,
        bot_configuration_store=bot_configuration_store,
    )

    mock_create = AsyncMock()
    with patch.object(FirstTimeMappingFlow, "create", mock_create):
        with pytest.raises(BotNotConfigured):
            await bot_tool(
                event=_event(),
                message=_message(text=_encrypt(KEYWORD)),
                device="device-1",
                conversation=_bot_conversation(),
            )

    bot_configuration_store.get_configuration_for.assert_awaited_once_with(map_id="map-1")
    bot_configured_messages_store.get_configured_messages_for.assert_not_called()
    mock_create.assert_not_called()


@pytest.mark.asyncio
async def test_call_raises_when_the_device_has_no_configured_messages():
    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)
    bot_configured_messages_store.get_configured_messages_for.return_value = BotConfiguredMessages(
        max_attempts_messages=BotMaxAttemptsMessages(
            max_attempts_quantity=3, notify_message="Too many tries", to_restart="restart", to_cancel="cancel"
        ),
        messages=[],
    )

    bot_tool = _make_bot_tool(bot_configured_messages_store=bot_configured_messages_store)

    with pytest.raises(BotMessagesNotConfigured):
        await bot_tool(
            event=_event(),
            message=_message(text=_encrypt(KEYWORD)),
            device="device-1",
            conversation=_bot_conversation(),
        )


@pytest.mark.asyncio
async def test_call_raises_when_max_attempts_is_not_configured():
    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)
    bot_configured_messages_store.get_configured_messages_for.return_value = BotConfiguredMessages(
        max_attempts_messages=None,
        messages=[BotMessage(id="start-1", bot_step=BotStep.START, prompt="Hi", error_message="")],
    )

    bot_tool = _make_bot_tool(bot_configured_messages_store=bot_configured_messages_store)

    with pytest.raises(BotMessagesNotConfigured):
        await bot_tool(
            event=_event(),
            message=_message(text=_encrypt(KEYWORD)),
            device="device-1",
            conversation=_bot_conversation(),
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("event_name", [
    EventName.USER_SEND_TEXT,
    EventName.USER_UPLOAD_PHOTO,
    EventName.USER_UPLOAD_VIDEO,
    EventName.USER_UPLOAD_AUDIO,
    EventName.USER_SEND_COORDINATES,
])
async def test_call_passes_the_triggering_event_name_through_unchanged(event_name):
    mock_create = AsyncMock(return_value=_fake_flow())

    bot_configured_messages_store = AsyncMock(spec=BotConfiguredMessagesStore)
    bot_configured_messages_store.get_configured_messages_for.return_value = _conversation()

    bot_tool = _make_bot_tool(bot_configured_messages_store=bot_configured_messages_store)

    with patch.object(FirstTimeMappingFlow, "create", mock_create):
        await bot_tool(
            event=_event(name=event_name),
            message=_message(text=_encrypt(KEYWORD)),
            device="device-1",
            conversation=_bot_conversation(),
        )

    fake_flow = mock_create.return_value
    fake_flow.call.assert_awaited_once()
    assert fake_flow.call.await_args.kwargs["current_event"] == event_name