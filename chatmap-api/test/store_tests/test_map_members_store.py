import re
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql

from db import Map, MapMember, SharePermission
from results.error import (
    InvalidMember,
    MapNotFound,
    NotAuthorized,
    StoreUnavailable,
    UnknownMember,
)
from store.map_members_store import MapMembersStore
from store.permissions import ROLES


def _patch_scope(db):
    scope = MagicMock()
    scope.return_value.__enter__.return_value = db
    scope.return_value.__exit__.return_value = False
    return patch("store.map_members_store.session_scope", scope)


def _db(members):
    """A map of owner-1 with its people, as {user_id: role}. An insert gives back the person it saved."""
    map_obj = Map(id="map-1", owner_id="owner-1", sharing=SharePermission.PRIVATE)
    rows = {user_id: MapMember(map_id="map-1", user_id=user_id, role=role) for user_id, role in members.items()}
    db = MagicMock()
    db.get.side_effect = lambda model, key: map_obj if model is Map else rows.get(key[1])

    def saved(statement):
        values = {column.key: value.value for column, value in statement._values.items()}
        return MagicMock(scalar_one=MagicMock(return_value=MapMember(**values)))
    db.execute.side_effect = saved
    return db


PEOPLE = {"admin-1": "admin", "val-1": "validator", "admin-2": "admin", "view-1": "viewer"}


@pytest.mark.parametrize("who, adds, role, allowed", [
    ("owner-1", "new-1", "admin", True),
    # An admin manages every person of the map, admins too
    ("admin-1", "new-1", "validator", True),
    ("admin-1", "admin-2", "viewer", True),
    # A validator or a viewer adds no one
    ("val-1", "new-1", "viewer", False),
    ("view-1", "new-1", "viewer", False),
])
async def test_who_can_add_whom_to_a_map(who, adds, role, allowed):
    db = _db(PEOPLE)
    with _patch_scope(db):
        if allowed:
            added = await MapMembersStore.add_member("map-1", who, adds, role, "x@example.org")
            assert (added.user_id, added.role, added.added_by) == (adds, role, who)
            db.commit.assert_called_once()
            # Read again after the commit, so the route can tell them
            db.refresh.assert_called_once_with(added)
        else:
            with pytest.raises(NotAuthorized):
                await MapMembersStore.add_member("map-1", who, adds, role, "x@example.org")
            db.execute.assert_not_called()
            db.commit.assert_not_called()


async def test_adding_someone_already_in_the_map_gives_them_the_new_role_in_one_statement():
    # Two people adding the same person at once make one member, not an error
    db = _db({})
    with _patch_scope(db):
        await MapMembersStore.add_member("map-1", "owner-1", "new-1", "viewer", "x@example.org")
    sql = str(db.execute.call_args.args[0].compile(dialect=postgresql.dialect()))
    assert re.search(r"ON CONFLICT \(map_id, user_id\) DO UPDATE SET role = excluded.role", sql)


async def test_the_owner_is_not_a_member():
    with _patch_scope(_db(PEOPLE)), pytest.raises(InvalidMember):
        await MapMembersStore.add_member("map-1", "owner-1", "owner-1", "viewer", "")


async def test_a_role_is_one_of_the_roles():
    with pytest.raises(InvalidMember):
        await MapMembersStore.add_member("map-1", "owner-1", "new-1", "owner", "")
    with pytest.raises(InvalidMember):
        await MapMembersStore.set_role("map-1", "owner-1", "val-1", "owner")


async def test_the_role_of_someone_in_the_map_changes_and_of_someone_else_does_not():
    db = _db(PEOPLE)
    with _patch_scope(db):
        assert (await MapMembersStore.set_role("map-1", "admin-1", "val-1", "admin")).role == "admin"
    db.commit.assert_called_once()

    # By id only someone already in the map: an id nobody checked is not saved
    db = _db(PEOPLE)
    with _patch_scope(db), pytest.raises(UnknownMember):
        await MapMembersStore.set_role("map-1", "owner-1", "nobody", "viewer")
    db.commit.assert_not_called()


async def test_anyone_can_leave_but_only_who_manages_people_takes_others_out():
    db = _db(PEOPLE)
    with _patch_scope(db):
        await MapMembersStore.remove_member("map-1", "val-1", "val-1")
    db.delete.assert_called_once()

    with _patch_scope(_db(PEOPLE)), pytest.raises(NotAuthorized):
        await MapMembersStore.remove_member("map-1", "val-1", "admin-1")


@pytest.mark.parametrize("call", [
    lambda member_id: MapMembersStore.remove_member("map-1", "outsider", member_id),
    lambda member_id: MapMembersStore.set_role("map-1", "outsider", member_id, "viewer"),
])
@pytest.mark.parametrize("member_id", ["val-1", "nobody"])
async def test_someone_without_a_role_does_not_learn_who_is_in_a_private_map(call, member_id):
    # The same answer whether the person is in the map or not
    db = _db(PEOPLE)
    with _patch_scope(db), pytest.raises(MapNotFound):
        await call(member_id)
    db.delete.assert_not_called()


def test_the_database_takes_only_the_roles_of_the_permissions():
    check = next(arg for arg in MapMember.__table_args__ if arg.name == "ck_map_members_role")
    assert set(re.findall(r"'(\w+)'", str(check.sqltext))) == set(ROLES)


# ---- the route ----

def _call_route(new_member, found=None, lookup_error=None, manages_error=None):
    from api.v2.routes.members import set_member
    request = MagicMock(cookies={"hanko": "session"})
    lookup = AsyncMock(return_value=found, side_effect=lookup_error)
    added = AsyncMock(return_value=MapMember(user_id="hanko-9", label="Ana Pérez", role="validator"))
    changed = AsyncMock(return_value=MapMember(user_id="val-1", label="", role="admin"))
    patches = (
        patch("api.v2.routes.members.account_of", lookup),
        patch("api.v2.routes.members.MapMembersStore.add_member", added),
        patch("api.v2.routes.members.MapMembersStore.set_role", changed),
        patch("api.v2.routes.members.MapMembersStore.check_manages", AsyncMock(side_effect=manages_error)),
    )
    return set_member("map-1", new_member, request, MagicMock(id="owner-1")), patches, lookup, added, changed


@pytest.mark.parametrize("found, status", [(None, 404), (("hanko-9", "Ana Pérez"), None), (("hanko-9", None), None)])
async def test_someone_is_added_by_the_email_of_their_hot_account(found, status):
    from api.v2.schemas.members import NewMember
    call, patches, lookup, added, changed = _call_route(NewMember(email=" Ana@Example.org ", role="validator"), found)
    with patches[0], patches[1], patches[2], patches[3]:
        if status:
            with pytest.raises(HTTPException) as raised:
                await call
            assert raised.value.status_code == status
            added.assert_not_awaited()
        else:
            await call
            # Told apart by their name in HOT, or by the email they were added with
            label = found[1] or "ana@example.org"
            added.assert_awaited_once_with("map-1", "owner-1", "hanko-9", "validator", label)
    lookup.assert_awaited_once_with("ana@example.org", "session")
    changed.assert_not_awaited()


async def test_by_id_only_the_role_of_someone_in_the_map_changes():
    from api.v2.schemas.members import NewMember
    call, patches, lookup, added, changed = _call_route(NewMember(user_id="val-1", role="admin"))
    with patches[0], patches[1], patches[2], patches[3]:
        assert (await call).role == "admin"
    changed.assert_awaited_once_with("map-1", "owner-1", "val-1", "admin")
    lookup.assert_not_awaited()
    added.assert_not_awaited()


async def test_a_login_of_hot_that_does_not_answer_says_so():
    from api.v2.schemas.members import NewMember
    call, patches, _, added, _ = _call_route(NewMember(email="ana@example.org", role="viewer"),
                                             lookup_error=StoreUnavailable)
    with patches[0], patches[1], patches[2], patches[3], pytest.raises(HTTPException) as raised:
        await call
    assert raised.value.status_code == 503
    added.assert_not_awaited()


@pytest.mark.parametrize("error, status", [(NotAuthorized, 403), (MapNotFound, 404)])
async def test_who_cannot_add_people_does_not_get_the_login_of_hot_asked_for_an_email(error, status):
    from api.v2.schemas.members import NewMember
    call, patches, lookup, added, _ = _call_route(NewMember(email="ana@example.org", role="viewer"),
                                                  found=("hanko-9", None), manages_error=error)
    with patches[0], patches[1], patches[2], patches[3], pytest.raises(HTTPException) as raised:
        await call
    assert raised.value.status_code == status
    lookup.assert_not_awaited()
    added.assert_not_awaited()


@pytest.mark.parametrize("who, allowed", [("owner-1", True), ("admin-1", True), ("val-1", False), ("view-1", False)])
async def test_only_who_manages_people_passes_the_check(who, allowed):
    with _patch_scope(_db(PEOPLE)):
        if allowed:
            await MapMembersStore.check_manages("map-1", who)
        else:
            with pytest.raises(NotAuthorized):
                await MapMembersStore.check_manages("map-1", who)


async def test_the_people_of_a_map_say_who_asks_among_them():
    from api.v2.routes.members import read_members
    rows = [MapMember(user_id="admin-1", label="admin@example.org", role="admin")]
    with patch("api.v2.routes.members.MapMembersStore.members", AsyncMock(return_value=("owner-1", rows))):
        answer = await read_members("map-1", MagicMock(id="admin-1"))
    assert answer.you == "admin-1"
    assert answer.owner_id == "owner-1"
    assert [member.role for member in answer.members] == ["admin"]
