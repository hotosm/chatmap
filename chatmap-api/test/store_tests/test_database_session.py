from datetime import datetime, timezone

import pytest

from db import Map
from store.contributors.authorization import Owner
from store.maps.store import MapStore, OwnedMap
from store.points.store import PointStore

_OWNER = Owner(user_id="owner-of-the-test", username="joaco")


def _add_map(database_session, map_id: str) -> None:
    database_session.add(Map(id=map_id, name="Plaza", owner_id=_OWNER.user_id))
    database_session.commit()


async def test_a_store_reads_what_the_test_wrote(database_session):
    _add_map(database_session, "map-of-the-test")

    assert await MapStore.owned_by(_OWNER.user_id) == [OwnedMap(map_id="map-of-the-test", map_name="Plaza")]


@pytest.mark.parametrize("run", ["first", "second"])
async def test_what_a_test_and_its_stores_write_is_gone_for_the_next_test(database_session, run):
    _add_map(database_session, "map-of-every-test")

    creation = await PointStore.create_point(
        map_id="map-of-every-test",
        author=_OWNER,
        latitude=-34.6,
        longitude=-58.38,
        time=datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc),
        message=None,
    )

    assert creation.created is True
