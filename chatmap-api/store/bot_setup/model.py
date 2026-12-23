from dataclasses import dataclass
from enum import Enum

from pydantic import BaseModel, ConfigDict
from sqlalchemy import Column, Enum as SqlEnum, ForeignKey, String

from bot.configured_messages import BotStep
from db import Base


class Channel(str, Enum):
    WHATSAPP = "whatsapp"
    APP = "app"


# One row per channel the bot of a map works on. A map without rows has only
# WhatsApp, which is how every bot worked before channels existed.
class BotChannel(Base):
    __tablename__ = "bot_channels"
    map_id = Column(String, ForeignKey("maps.id", ondelete="CASCADE"), primary_key=True)
    channel = Column(
        SqlEnum(Channel, name="bot_channel", values_callable=lambda enum: [member.value for member in enum]),
        primary_key=True,
    )


class SetupMessage(BaseModel):
    model_config = ConfigDict(frozen=True, from_attributes=True)

    id: str | None
    bot_step: BotStep
    position: int | None
    prompt: str
    error_message: str | None
    options: list[str]


@dataclass(frozen=True)
class MaxAttempts:
    id: str | None = None
    max_attempts_quantity: int = 3
    notify_message: str = ""
    to_restart: str = ""
    to_cancel: str = ""


@dataclass(frozen=True)
class Setup:
    bot_active: bool
    channels: frozenset[Channel]
    messages: list[SetupMessage]
    max_attempts_messages: MaxAttempts
    keyword: str | None = None


@dataclass(frozen=True)
class MapSetup:
    is_live: bool
    setup: Setup


@dataclass(frozen=True)
class Template:
    id: str
    name: str | None


class QuestionKind(str, Enum):
    SINGLE_CHOICE = "single_choice"
    FREE_TEXT = "free_text"


class AppBotStep(BaseModel):
    model_config = ConfigDict(frozen=True)

    prompt: str
    error_message: str


class AppBotQuestion(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    kind: QuestionKind
    prompt: str
    error_message: str
    options: list[str]


class AppBotMaxAttempts(BaseModel):
    model_config = ConfigDict(frozen=True)

    max_attempts_quantity: int
    notify_message: str
    to_restart: str
    to_cancel: str


class AppBot(BaseModel):
    model_config = ConfigDict(frozen=True)

    start: str
    location: AppBotStep
    media: AppBotStep
    end: str
    max_attempts: AppBotMaxAttempts
    survey_questions: list[AppBotQuestion]
