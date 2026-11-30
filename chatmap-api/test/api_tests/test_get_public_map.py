import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy.orm import Session

# main.py wires up hotosm_auth_fastapi at import time, which requires these to
# be set even though these tests never talk to Hanko.
os.environ.setdefault("HANKO_API_URL", "http://localhost:8002")
os.environ.setdefault("COOKIE_SECRET", "dev-secret-key-min-32-bytes-long!")

from db import Map, SharePermission
from main import get_public_map


def _map(sharing=SharePermission.PRIVATE, owner_id="owner-1"):
    return Map(id="map-1", owner_id=owner_id, sharing=sharing)


def _db(map_obj):
    db = MagicMock(spec=Session)
    db.get.return_value = map_obj
    return db


def _user(user_id):
    return SimpleNamespace(id=user_id)


async def _status(map_obj, user):
    with pytest.raises(HTTPException) as exc:
        await get_public_map(map_id="map-1", request=MagicMock(), user=user, db=_db(map_obj))
    return exc.value.status_code


async def test_a_map_that_is_not_there_is_not_found():
    assert await _status(None, None) == 404


async def test_a_map_that_is_not_there_is_not_found_also_when_logged_in():
    # It broke reading the owner of no map (500)
    assert await _status(None, _user("owner-1")) == 404


async def test_a_private_map_asks_to_log_in_who_is_not():
    assert await _status(_map(), None) == 401


async def test_a_private_map_is_forbidden_to_who_is_logged_in_but_not_its_owner():
    assert await _status(_map(), _user("someone-else")) == 403


@pytest.mark.parametrize("sharing, user", [
    (SharePermission.PUBLIC, None),
    (SharePermission.PRIVATE, _user("owner-1")),
])
async def test_a_public_map_or_its_owner_get_the_map(sharing, user):
    map_obj = _map(sharing)
    with patch("main.map_response", AsyncMock(return_value="the map")) as response:
        result = await get_public_map(map_id="map-1", request=MagicMock(), user=user, db=_db(map_obj))
    assert result == "the map"
    # The map, and whether who asks is its owner
    assert response.await_args.args[1:] == (map_obj, user is not None)
