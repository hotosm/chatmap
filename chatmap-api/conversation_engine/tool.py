import base64
import logging

from Crypto.Cipher import AES

from bot.flows.flow import BotFlowContext
from conversation_engine.conversation import Conversation
from conversation_engine.event import Event
from bot.flows.first_time_mapping.flow import FirstTimeMappingFlow, FirstTimeMappingState
from db import get_live_map_id, session_scope
from results.error import BotNotConfigured, BotMessagesNotConfigured
from store.bot_consumed_messages_store import BotConsumedMessagesStore
from store.bot_configured_messages_store import BotConfiguredMessagesStore
from store.bot_configuration_store import BotConfigurationStore
from store.bot_state_store import BotStateStore
from store.message_to_send_store import MessageToSendStore
from store.survey_responses_store import SurveyResponsesStore
from settings import CHATMAP_ENC_KEY
from store.received_messages_store import ReceivedMessage

logger = logging.getLogger(__name__)


# TODO: duplicated from data.py's decrypt_message; extract to a shared module.
def _decrypt_text(encoded_data: str) -> str:
    if not encoded_data:
        return encoded_data

    key = CHATMAP_ENC_KEY.encode("utf-8")
    raw = base64.b64decode(encoded_data)
    nonce_size = 12
    nonce = raw[:nonce_size]
    ciphertext = raw[nonce_size:]
    cipher = AES.new(key, AES.MODE_GCM, nonce=nonce)
    plaintext = cipher.decrypt_and_verify(ciphertext[:-16], ciphertext[-16:])
    return plaintext.decode("utf-8")


class BotTool:
    def __init__(
            self, bot_state_store: BotStateStore,
            message_to_send_store: MessageToSendStore,
            bot_consumed_messages_store: BotConsumedMessagesStore,
            survey_responses_store: SurveyResponsesStore,
            bot_configured_messages_store: BotConfiguredMessagesStore,
            bot_configuration_store: BotConfigurationStore
    ):
        self.bot_state_store = bot_state_store
        self.message_to_send_store = message_to_send_store
        self.bot_consumed_messages_store = bot_consumed_messages_store
        self.survey_responses_store = survey_responses_store
        self.bot_configured_messages_store = bot_configured_messages_store
        self.bot_configuration_store = bot_configuration_store

    async def __call__(self, event: Event, message: ReceivedMessage, device: str, conversation: Conversation):
        with session_scope() as db:
            map_id = get_live_map_id(db, device)

        bot_configuration = await self.bot_configuration_store.get_configuration_for(map_id=map_id)

        if not bot_configuration.keyword:
            logger.info(f"Bot configuration: '{map_id}' has an incomplete configuration")
            raise BotNotConfigured(bot_configuration_id=bot_configuration.id)

        configured_messages = await self.bot_configured_messages_store.get_configured_messages_for(bot_configuration_id=bot_configuration.id)
        if not configured_messages.messages or configured_messages.max_attempts_messages is None:
            logger.info(f"Map: '{map_id}' has an incomplete bot messages configuration")
            raise BotMessagesNotConfigured(message_id=message.id)

        bot_state_key = f"bot_state:{FirstTimeMappingFlow.name}:{message.sender}{message.chat}"

        flow = await FirstTimeMappingFlow.create(
            bot_state_key=bot_state_key,
            bot_state_store=self.bot_state_store,
            message_to_send_store=self.message_to_send_store,
            bot_consumed_messages_store=self.bot_consumed_messages_store,
            survey_responses_store=self.survey_responses_store
        )

        answer = _decrypt_text(message.text)

        # The keyword only gates the start of a conversation: once one is in
        # progress, every event belongs to the flow.
        if flow.state == FirstTimeMappingState.IDLE and answer.strip().lower() != bot_configuration.keyword.strip().lower():
            logger.info(f"Device: '{device}' is idle and the message is not the activation keyword, ignoring it")
            return

        point_id = await self.bot_state_store.fetch_field(bot_state_key=bot_state_key, field="point_id")

        context = BotFlowContext(
            state_key=bot_state_key,
            recipient=message.sender_enc,
            sender=device,
            answer=answer,
            message_id=message.id,
            occurred_at=event.occurred_at,
            point_id=point_id,
            map_id=map_id,
            configured_messages=configured_messages,
        )

        await flow.call(current_event=event.name, context=context)
