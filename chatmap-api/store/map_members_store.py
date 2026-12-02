"""
The people of a map other than its owner, each with a role (see
store.permissions). Whoever can MANAGE_PEOPLE adds them, changes their role
and takes them out; anyone can leave a map. The owner is not a member: it
cannot be added nor taken out.
"""
import logging

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError

from db import MapMember, session_scope
from results.error import InvalidMember, StoreUnavailable, UnknownMember
from store.permissions import MANAGE_PEOPLE, ROLES, require

logger = logging.getLogger(__name__)


def _check_role(role: str) -> None:
    if role not in ROLES:
        raise InvalidMember("a role is admin, validator or viewer")


class MapMembersStore:

    @classmethod
    async def members(cls, map_id: str, user_id: str) -> tuple[str, list[MapMember]]:
        """The owner of the map and its other people, oldest first."""
        with session_scope() as db:
            try:
                map_obj = require(db, map_id, user_id, MANAGE_PEOPLE)
                rows = db.execute(
                    select(MapMember).where(MapMember.map_id == map_id).order_by(MapMember.created_at)
                ).scalars().all()
                return map_obj.owner_id, list(rows)
            except SQLAlchemyError as error:
                logger.error(f"Fetch the people of map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def check_manages(cls, map_id: str, user_id: str) -> None:
        """
        Whether the user can manage the people of the map, asked before the
        login of HOT is asked for an email: who cannot does not learn through
        the map whether an email has a HOT account.
        """
        with session_scope() as db:
            try:
                require(db, map_id, user_id, MANAGE_PEOPLE)
            except SQLAlchemyError as error:
                logger.error(f"Fetch the role in map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def add_member(cls, map_id: str, user_id: str, member_id: str, role: str, label: str) -> MapMember:
        """
        Adds someone to a map with a role, found by the email of their HOT
        account; someone already in it takes that role. Returns them.
        """
        _check_role(role)
        with session_scope() as db:
            try:
                map_obj = require(db, map_id, user_id, MANAGE_PEOPLE)
                if member_id == map_obj.owner_id:
                    raise InvalidMember("the owner of a map can do everything already")
                # One statement, so two people adding the same person at once make one member
                added = insert(MapMember).values(
                    map_id=map_id, user_id=member_id, role=role, label=label, added_by=user_id,
                )
                member = db.execute(
                    added.on_conflict_do_update(
                        index_elements=["map_id", "user_id"],
                        set_={"role": added.excluded.role, "label": added.excluded.label},
                    ).returning(MapMember).execution_options(populate_existing=True)
                ).scalar_one()
                db.commit()
                db.refresh(member)
                return member
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Add a person to map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def set_role(cls, map_id: str, user_id: str, member_id: str, role: str) -> MapMember:
        """Gives another role to someone already in the map. Returns them."""
        _check_role(role)
        with session_scope() as db:
            try:
                # Asked first, so who cannot manage the people of the map does not learn who is in it
                require(db, map_id, user_id, MANAGE_PEOPLE)
                member = db.get(MapMember, (map_id, member_id))
                if member is None:
                    raise UnknownMember(member_id)
                member.role = role
                db.commit()
                db.refresh(member)
                return member
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Change the role of a person of map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable

    @classmethod
    async def remove_member(cls, map_id: str, user_id: str, member_id: str) -> None:
        """Takes someone out of a map: whoever can manage its people, or they themselves, leaving it."""
        with session_scope() as db:
            try:
                # Asked first, so who cannot manage the people of the map does not learn who is in it
                if member_id != user_id:
                    require(db, map_id, user_id, MANAGE_PEOPLE)
                member = db.get(MapMember, (map_id, member_id))
                if member is None:
                    raise UnknownMember(member_id)
                db.delete(member)
                db.commit()
            except SQLAlchemyError as error:
                db.rollback()
                logger.error(f"Take out a person of map '{map_id}' failed with: {type(error).__name__}")
                raise StoreUnavailable
