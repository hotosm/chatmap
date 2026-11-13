"""
Who can do what in a map. Its owner can do everything; other people have a
role in it (map_members): an admin sets up the map and its people, a
validator works with the messages, a viewer sees the map. What each role can
do is fixed, and written here only, as data. Any store does
`require(db, map_id, user_id, action)` before doing an action, or `role_of`
and `actions_of` to tell what a person can do.

To anyone without a role, a private map does not exist (MapNotFound); a
public map they can see. To someone with a role that does not allow an
action, it is NotAuthorized.
"""
from db import Map, MapMember, SharePermission
from results.error import MapNotFound, NotAuthorized

OWNER = "owner"
ADMIN = "admin"
VALIDATOR = "validator"
VIEWER = "viewer"
# The roles someone other than the owner can have, from the one that can do the least
ROLES = (VIEWER, VALIDATOR, ADMIN)

# The map, its places and what they show, their history without the messages, its exports
SEE = "see"
# The texts of the messages of its groups
READ_MESSAGES = "read_messages"
# Link messages, dismiss them, answer what they suggest, give or undo values by hand
REVIEW = "review"
CREATE_PLACES = "create_places"
# Take places out, their other names
EDIT_PLACES = "edit_places"
# The keys and their words, the rules, the places of each group, how long messages are kept
CONFIGURE = "configure"
# Add and take out the people of the map, invite contributors of the app
MANAGE_PEOPLE = "manage_people"
# The map itself: its name, its sharing, the phone and groups it listens to, its bot, removing it
OWN = "own"

ACTIONS = {
    VIEWER: {SEE},
    VALIDATOR: {SEE, READ_MESSAGES, REVIEW, CREATE_PLACES},
    ADMIN: {SEE, READ_MESSAGES, REVIEW, CREATE_PLACES, EDIT_PLACES, CONFIGURE, MANAGE_PEOPLE},
}
EVERYTHING = set().union(*ACTIONS.values()) | {OWN}


def actions_of(role: str | None) -> set[str]:
    """What a role can do in a map. Nothing without a role."""
    if role == OWNER:
        return set(EVERYTHING)
    return set(ACTIONS.get(role, ()))


def role_of(db, map_obj: Map, user_id: str | None) -> str | None:
    """The role of a person in a map: OWNER, one of ROLES, or None."""
    if user_id is None:
        return None
    if map_obj.owner_id == user_id:
        return OWNER
    member = db.get(MapMember, (map_obj.id, user_id))
    return member.role if member is not None else None


def require(db, map_id: str, user_id: str | None, action: str) -> Map:
    """
    The map, when the person can do the action in it. To someone without a
    role it does not exist, unless it is public and the action is to see it;
    to someone whose role does not allow it, it is not authorized.
    """
    map_obj = db.get(Map, map_id)
    if map_obj is None:
        raise MapNotFound
    role = role_of(db, map_obj, user_id)
    if role is None:
        if action == SEE and map_obj.sharing == SharePermission.PUBLIC:
            return map_obj
        raise MapNotFound
    if action not in actions_of(role):
        raise NotAuthorized
    return map_obj
