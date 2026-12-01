from sqlalchemy import delete, exists, func, insert, or_, select, update

from bot.configured_messages import SURVEY_STEPS
from db import Map
from store.bot_configured_messages_store import BotMessage
from store.bot_setup.model import BotChannel, Channel


def map_state(db, map_id: str):
    return db.execute(
        select(Map.owner_id, Map.is_live, Map.bot_active).where(Map.id == map_id)
    ).one_or_none()


def stored_channels(db, map_id: str) -> set[Channel]:
    return set(db.execute(select(BotChannel.channel).where(BotChannel.map_id == map_id)).scalars())


def replace_channels(db, map_id: str, channels: frozenset[Channel]) -> None:
    db.execute(delete(BotChannel).where(BotChannel.map_id == map_id))
    db.execute(insert(BotChannel).values([{"map_id": map_id, "channel": channel} for channel in channels]))


def set_bot_active(db, map_id: str, bot_active: bool) -> None:
    db.execute(update(Map).where(Map.id == map_id).values(bot_active=bot_active))


def survey_question_count(db, map_id: str) -> int:
    query = (
        select(func.count())
        .select_from(BotMessage)
        .where(BotMessage.map_id == map_id, BotMessage.bot_step.in_(SURVEY_STEPS))
    )
    return db.execute(query).scalar_one()


def owned_maps_newest_first(db, user_id: str):
    return db.execute(
        select(Map.id, Map.name).where(Map.owner_id == user_id).order_by(Map.created_at.desc())
    ).all()


def messages_of_maps(db, map_ids: list[str]) -> list[BotMessage]:
    query = (
        select(BotMessage)
        .where(BotMessage.map_id.in_(map_ids))
        .order_by(BotMessage.position.asc().nullsfirst())
    )
    return list(db.execute(query).scalars())


def channels_of_maps(db, map_ids: list[str]):
    return db.execute(select(BotChannel.map_id, BotChannel.channel).where(BotChannel.map_id.in_(map_ids))).all()


def app_survey_questions(db, map_ids: list[str]):
    """The survey questions of the maps whose bot is on and works on the app, in the order they are asked."""
    query = (
        select(
            BotMessage.map_id,
            BotMessage.id,
            BotMessage.bot_step.label("kind"),
            BotMessage.content.label("prompt"),
            BotMessage.options,
        )
        .join(Map, Map.id == BotMessage.map_id)
        .join(BotChannel, (BotChannel.map_id == BotMessage.map_id) & (BotChannel.channel == Channel.APP))
        .where(BotMessage.map_id.in_(map_ids), Map.bot_active, BotMessage.bot_step.in_(SURVEY_STEPS))
        .order_by(BotMessage.map_id, BotMessage.position, BotMessage.id)
    )
    return db.execute(query).all()


def works_on_whatsapp():
    """Whether the bot of a map works on WhatsApp: it has the whatsapp channel, or no channels at all."""
    any_channel = exists().where(BotChannel.map_id == Map.id)
    whatsapp = exists().where(BotChannel.map_id == Map.id, BotChannel.channel == Channel.WHATSAPP)

    return or_(whatsapp, ~any_channel)
