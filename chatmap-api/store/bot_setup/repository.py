from sqlalchemy import delete, exists, insert, or_, select, update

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


def map_ids_with_the_bot_on_the_app(db, map_ids: list[str]) -> list[str]:
    query = (
        select(Map.id)
        .join(BotChannel, BotChannel.map_id == Map.id)
        .where(Map.id.in_(map_ids), Map.bot_active, BotChannel.channel == Channel.APP)
    )
    return list(db.execute(query).scalars())


def works_on_whatsapp():
    """Whether the bot of a map works on WhatsApp: it has the whatsapp channel, or no channels at all."""
    any_channel = exists().where(BotChannel.map_id == Map.id)
    whatsapp = exists().where(BotChannel.map_id == Map.id, BotChannel.channel == Channel.WHATSAPP)

    return or_(whatsapp, ~any_channel)
