from pydantic import BaseModel, ConfigDict

from bot.configured_messages import BotStep
from store.bot_setup.model import Channel, MapSetup, MaxAttempts, Setup, SetupMessage


class BotMessageItem(BaseModel):
    """
    One message of the bot. A message without an id is a new one; the id of
    an existing message is kept across edits because the survey answers are
    stored under it.
    """
    model_config = ConfigDict(from_attributes=True)

    id: str | None = None
    bot_step: BotStep
    position: int | None = None
    prompt: str = ""
    error_message: str | None = None
    options: list[str] = []


class MaxAttemptsItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str | None = None
    max_attempts_quantity: int = 3
    notify_message: str = ""
    to_restart: str = ""
    to_cancel: str = ""


class BotSetupRequest(BaseModel):
    bot_active: bool
    channels: frozenset[Channel]
    keyword: str | None = None
    messages: list[BotMessageItem] = []
    max_attempts_messages: MaxAttemptsItem = MaxAttemptsItem()

    def to_setup(self) -> Setup:
        messages = [SetupMessage.model_validate(message) for message in self.messages]
        max_attempts_messages = MaxAttempts(**self.max_attempts_messages.model_dump())

        return Setup(
            bot_active=self.bot_active,
            channels=self.channels,
            keyword=self.keyword,
            messages=messages,
            max_attempts_messages=max_attempts_messages,
        )


class BotSetupResponse(BaseModel):
    is_live: bool
    bot_active: bool
    channels: list[Channel]
    keyword: str | None = None
    messages: list[BotMessageItem]
    max_attempts_messages: MaxAttemptsItem

    @classmethod
    def from_map_setup(cls, map_setup: MapSetup) -> "BotSetupResponse":
        setup = map_setup.setup
        # In the order the channels are declared, so the same setup always reads the same
        channels = [channel for channel in Channel if channel in setup.channels]
        messages = [BotMessageItem.model_validate(message) for message in setup.messages]
        max_attempts_messages = MaxAttemptsItem.model_validate(setup.max_attempts_messages)

        return cls(
            is_live=map_setup.is_live,
            bot_active=setup.bot_active,
            channels=channels,
            keyword=setup.keyword,
            messages=messages,
            max_attempts_messages=max_attempts_messages,
        )


class BotTemplateItem(BaseModel):
    id: str
    name: str | None


class BotTemplatesResponse(BaseModel):
    templates: list[BotTemplateItem]
