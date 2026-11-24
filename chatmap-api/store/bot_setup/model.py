from dataclasses import dataclass
from enum import Enum

from sqlalchemy import Column, Enum as SqlEnum, ForeignKey, String

from bot.configured_messages import BotStep
from db import Base


class Channel(str, Enum):
    WHATSAPP = "whatsapp"
    APP = "app"

    def __repr__(self) -> str:
        return f"<{self.value!r}>"


# One row per channel the bot of a map works on. A map without rows has only
# WhatsApp, which is how every bot worked before channels existed.
class BotChannel(Base):
    __tablename__ = "bot_channels"
    map_id = Column(String, ForeignKey("maps.id", ondelete="CASCADE"), primary_key=True)
    channel = Column(
        SqlEnum(Channel, name="bot_channel", values_callable=lambda enum: [member.value for member in enum]),
        primary_key=True,
    )


@dataclass(frozen=True)
class SetupMessage:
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
    max_attempts: MaxAttempts


@dataclass(frozen=True)
class MapSetup:
    is_live: bool
    setup: Setup


@dataclass(frozen=True)
class Template:
    id: str
    name: str | None


@dataclass(frozen=True)
class SurveyQuestion:
    id: str
    kind: BotStep
    prompt: str
    options: list[str]
