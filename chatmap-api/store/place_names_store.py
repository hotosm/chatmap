"""
The other names of the places of a map, as the chats write them ("Ein
Rihan", "عين الريحان"): a line of a message that says one of them names the
place (see recognition.vocabulary). Who sees the map sees them; who edits its
places writes them.
"""
import logging

from sqlalchemy import delete, select
from sqlalchemy.exc import SQLAlchemyError

from db import PlaceName, Point, session_scope
from results.error import MapNotFound, StoreUnavailable, UnknownPoint
from store.permissions import EDIT_PLACES, SEE, require

logger = logging.getLogger(__name__)


def _place_for(db, point_id: str, user_id: str, action: str) -> Point:
    """
    The place, when the user can do the action in its map and it was not
    removed. A report has no other names; to anyone who cannot see its map
    it does not exist.
    """
    point = db.get(Point, point_id)
    if point is None or point.removed or not point.place:
        raise UnknownPoint(point_id)
    try:
        require(db, point.map_id, user_id, action)
    except MapNotFound:
        raise UnknownPoint(point_id)
    return point


def names_of(db, point_ids) -> dict[str, list[str]]:
    """The other names of points, by point, in their order."""
    names: dict[str, list[str]] = {}
    for point_id, name in db.execute(
        select(PlaceName.point_id, PlaceName.name)
        .where(PlaceName.point_id.in_(point_ids))
        .order_by(PlaceName.point_id, PlaceName.position)
    ).all():
        names.setdefault(point_id, []).append(name)
    return names


class PlaceNamesStore:

    @classmethod
    async def names(cls, point_id: str, user_id: str) -> list[str]:
        with session_scope() as db:
            try:
                _place_for(db, point_id, user_id, SEE)
                return names_of(db, [point_id]).get(point_id, [])
            except SQLAlchemyError as error:
                logger.error(f"Fetch the names of point '{point_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def set_names(cls, point_id: str, user_id: str, names: list[str]) -> tuple[str, list[str]]:
        """The other names of a point, instead of the ones it had, in this order. Returns its map and them."""
        with session_scope() as db:
            try:
                point = _place_for(db, point_id, user_id, EDIT_PLACES)
                db.execute(delete(PlaceName).where(PlaceName.point_id == point_id))
                db.add_all(PlaceName(point_id=point_id, name=name, position=i) for i, name in enumerate(names))
                db.commit()
                return point.map_id, names
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Save the names of point '{point_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable
