from pydantic import BaseModel

from bot.configured_messages import BotStep
from store.bot_setup.model import Channel


class BotMessageItem(BaseModel):
    """
    One message of the bot. A message without an id is a new one; the id of
    an existing message is kept across edits because the survey answers are
    stored under it.
    """
    id: str | None = None
    bot_step: BotStep
    position: int | None = None
    prompt: str = ""
    error_message: str | None = None
    options: list[str] = []


class MaxAttemptsItem(BaseModel):
    id: str | None = None
    max_attempts_quantity: int = 3
    notify_message: str = ""
    to_restart: str = ""
    to_cancel: str = ""


class BotSetupRequest(BaseModel):
    bot_active: bool
    channels: list[Channel]
    messages: list[BotMessageItem] = []
    max_attempts_messages: MaxAttemptsItem = MaxAttemptsItem()


class BotSetupResponse(BaseModel):
    is_live: bool
    bot_active: bool
    channels: list[Channel]
    messages: list[BotMessageItem]
    max_attempts_messages: MaxAttemptsItem


class BotTemplateItem(BaseModel):
    id: str
    name: str | None


class BotTemplatesResponse(BaseModel):
    templates: list[BotTemplateItem]
