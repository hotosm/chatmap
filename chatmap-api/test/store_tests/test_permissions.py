from unittest.mock import MagicMock

import pytest

from db import Map, MapMember, SharePermission
from results.error import MapNotFound, NotAuthorized
from store.permissions import (
    ADMIN,
    CONFIGURE,
    CREATE_PLACES,
    EDIT_PLACES,
    MANAGE_PEOPLE,
    OWN,
    OWNER,
    READ_MESSAGES,
    REVIEW,
    SEE,
    VALIDATOR,
    VIEWER,
    actions_of,
    require,
)


def _map(sharing=SharePermission.PRIVATE):
    return Map(id="map-1", owner_id="owner-1", sharing=sharing)


@pytest.mark.parametrize("role, can", [
    (OWNER, {SEE, READ_MESSAGES, REVIEW, CREATE_PLACES, EDIT_PLACES, CONFIGURE, MANAGE_PEOPLE, OWN}),
    (ADMIN, {SEE, READ_MESSAGES, REVIEW, CREATE_PLACES, EDIT_PLACES, CONFIGURE, MANAGE_PEOPLE}),
    (VALIDATOR, {SEE, READ_MESSAGES, REVIEW, CREATE_PLACES}),
    (VIEWER, {SEE}),
    (None, set()),
])
def test_each_role_does_what_it_can(role, can):
    assert actions_of(role) == can


def _db(map_obj, member_role=None):
    db = MagicMock()
    db.get.side_effect = lambda model, key: map_obj if model is Map else (
        MapMember(map_id="map-1", user_id=key[1], role=member_role) if member_role else None
    )
    return db


@pytest.mark.parametrize("user_id, member_role, sharing, action, raised", [
    ("owner-1", None, SharePermission.PRIVATE, OWN, None),
    ("val-1", VALIDATOR, SharePermission.PRIVATE, REVIEW, None),
    # A role that does not allow it: not authorized
    ("val-1", VALIDATOR, SharePermission.PRIVATE, CONFIGURE, NotAuthorized),
    # Without a role a private map does not exist, and a public one is only to see
    ("other-1", None, SharePermission.PRIVATE, SEE, MapNotFound),
    ("other-1", None, SharePermission.PUBLIC, SEE, None),
    ("other-1", None, SharePermission.PUBLIC, READ_MESSAGES, MapNotFound),
    (None, None, SharePermission.PUBLIC, SEE, None),
])
def test_an_action_is_allowed_only_to_who_can_do_it(user_id, member_role, sharing, action, raised):
    db = _db(_map(sharing=sharing), member_role)
    if raised:
        with pytest.raises(raised):
            require(db, "map-1", user_id, action)
    else:
        assert require(db, "map-1", user_id, action).id == "map-1"
