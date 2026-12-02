from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from db import Map, MapKey, MapKeyValue, Point, PointTag
from results.error import (
    ArchivedValue,
    InvalidTagValue,
    NotAuthorized,
    UnknownKey,
    UnknownTagChange,
    UnknownValue,
)
from store.point_tags_store import PointTagsStore, give_tag

STATUS = MapKey(id="k-1", map_id="map-1", key="Status", single=True, closed=True)
NOTES = MapKey(id="k-2", map_id="map-1", key="Notes", single=False, closed=False)


pytestmark = pytest.mark.usefixtures("owners_only")

def _patch_scope(db):
    scope = MagicMock()
    scope.return_value.__enter__.return_value = db
    scope.return_value.__exit__.return_value = False
    return patch("store.point_tags_store.session_scope", scope)


def _db(option=None, current=()):
    """A session that finds this option and the tags the point has now."""
    db = MagicMock()
    db.get.return_value = option
    db.execute.return_value.scalars.return_value = list(current)
    return db


def _give(db, key=STATUS, action="set", value_id=None, value=None):
    with patch("store.point_tags_store.record_change") as record:
        give_tag(db, "p-1", key, action, value_id, value, None, "user-1")
    return record


# ---- give_tag ----

def test_a_key_with_a_list_needs_one_of_its_values():
    with pytest.raises(InvalidTagValue):
        _give(_db(), value="Open")
    with pytest.raises(InvalidTagValue):
        _give(_db())


def test_a_value_of_another_key_is_not_taken():
    with pytest.raises(UnknownValue):
        _give(_db(option=MapKeyValue(id="v-9", key_id="k-9")), value_id="v-9")


def test_an_archived_value_is_not_given():
    archived = MapKeyValue(id="v-1", key_id="k-1", archived_at=datetime(2026, 10, 6, tzinfo=UTC))

    with pytest.raises(ArchivedValue):
        _give(_db(option=archived), value_id="v-1")


def test_a_free_key_takes_a_text():
    with pytest.raises(InvalidTagValue):
        _give(_db(), key=NOTES, value_id="v-1")


def test_a_value_of_the_list_is_written_down():
    option = MapKeyValue(id="v-1", key_id="k-1", value="Open")

    record = _give(_db(option=option), value_id="v-1")

    record.assert_called_once()
    assert record.call_args.kwargs["option"] is option


def test_taking_out_what_the_point_does_not_have_writes_nothing():
    record = _give(_db(current=[]), action="remove")

    record.assert_not_called()


def test_taking_out_a_value_the_point_does_not_have_writes_nothing():
    current = [PointTag(point_id="p-1", key_id="k-1", value_id="v-1")]
    other = MapKeyValue(id="v-2", key_id="k-1")

    assert not _give(_db(option=other, current=current), action="remove", value_id="v-2").called


def test_taking_out_a_free_value_needs_the_one_the_point_has():
    current = [PointTag(point_id="p-1", key_id="k-2", value="near the school")]

    assert not _give(_db(current=current), key=NOTES, action="remove", value="other").called
    assert _give(_db(current=current), key=NOTES, action="remove", value="near the school").called


# ---- PointTagsStore ----

def _db_point(owner_id="user-1", key=STATUS):
    db = MagicMock()
    db.execute.return_value.one_or_none.return_value = SimpleNamespace(Point=Point(id="p-1", map_id="map-1"))
    db.get.side_effect = lambda model, _: Map(id="map-1", owner_id=owner_id) if model is Map else key
    return db


async def test_only_the_owner_gives_tags():
    with _patch_scope(_db_point(owner_id="someone-else")), pytest.raises(NotAuthorized):
        await PointTagsStore.set_point_tag("p-1", "k-1", "user-1", "set", value_id="v-1")


async def test_a_point_does_not_take_a_key_of_another_map():
    other = MapKey(id="k-9", map_id="map-2", single=True, closed=True)

    with _patch_scope(_db_point(key=other)), pytest.raises(UnknownKey):
        await PointTagsStore.set_point_tag("p-1", "k-9", "user-1", "set", value_id="v-1")


async def test_only_the_owner_sees_the_history():
    db = MagicMock()
    db.execute.return_value.scalar_one_or_none.return_value = Map(id="map-1", owner_id="someone-else")

    with _patch_scope(db), pytest.raises(NotAuthorized):
        await PointTagsStore.history("p-1", "user-1")


async def test_the_history_tells_the_group_of_each_message():
    db = MagicMock()
    db.execute.return_value.scalar_one_or_none.return_value = Map(id="map-1", owner_id="user-1")
    change = SimpleNamespace(id=1)
    rows = [(change, "Status", "the north access is open", "Neighbours")]
    db.execute.return_value.tuples.return_value = rows

    with _patch_scope(db):
        assert await PointTagsStore.history("p-1", "user-1") == rows
        # A viewer sees what changed, not the messages
        with patch("store.point_tags_store.role_of", return_value="viewer"):
            assert await PointTagsStore.history("p-1", "user-2") == [(change, "Status", None, None)]

    # A change whose message is gone keeps coming, without its group
    query = str(db.execute.call_args_list[1].args[0])
    assert "chat_groups.name" in query
    assert "LEFT OUTER JOIN chat_groups" in query


async def test_undoing_an_unknown_change_fails():
    db = MagicMock()
    db.get.return_value = None

    with _patch_scope(db), pytest.raises(UnknownTagChange):
        await PointTagsStore.set_undone(999, "user-1", True)


async def test_a_change_of_a_map_the_point_was_in_before_does_not_come_back():
    # The point moved to map-1; the change is of a key of its old map
    db = _db_point(key=MapKey(id="k-9", map_id="map-2"))
    db.get.side_effect = [
        SimpleNamespace(point_id="p-1", key_id="k-9"), Map(id="map-1", owner_id="user-1"), MapKey(id="k-9", map_id="map-2"),
    ]

    with _patch_scope(db), pytest.raises(UnknownTagChange):
        await PointTagsStore.set_undone(1, "user-1", True)


async def test_an_export_gives_what_each_point_shows_for_each_key_as_text():
    now = datetime(2026, 11, 13, 12, tzinfo=UTC)
    day, hours = timedelta(days=1), timedelta(hours=6)
    db = MagicMock()
    # (point, key, option, lasts, free text, confirmed at)
    db.execute.return_value.all.return_value = [
        ("p-1", "Status", "Closed", day, None, now - hours),
        ("p-1", "Note", None, None, "a tree fell", now - day),
        # Nobody confirmed it for longer than it lasts: the map shows it as unknown
        ("p-2", "Status", "Open", hours, None, now - day),
        # Many values of a key go together, in order
        ("p-3", "Services", "Water", None, None, now), ("p-3", "Services", "Fuel", None, None, now),
    ]

    with _patch_scope(db):
        shown = await PointTagsStore.shown_tags("map-1", now)

    assert shown == {
        "p-1": {"Status": "Closed", "Note": "a tree fell"},
        "p-2": {"Status": "unknown"},
        "p-3": {"Services": "Water, Fuel"},
    }
