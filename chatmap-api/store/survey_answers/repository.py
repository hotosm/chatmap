from sqlalchemy import exists, select

from db import Map, Point
from store.bot_setup.model import BotChannel, Channel


def answer_target(db, point_id: str):
    """The point's map, who owns it and who made the point, and whether its survey is open on the app."""
    on_app = exists().where(BotChannel.map_id == Point.map_id, BotChannel.channel == Channel.APP)
    query = (
        select(Point.map_id, Point.contributor_id, Map.owner_id, Map.bot_active, on_app.label("on_app"))
        .join(Map, Map.id == Point.map_id)
        .where(Point.id == point_id)
    )

    return db.execute(query).one_or_none()
