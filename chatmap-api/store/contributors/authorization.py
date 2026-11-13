from dataclasses import dataclass

from db import MapMember
from results.error import MapNotFound, NotAuthorized
from store.contributors.model import Contributor
from store.contributors.repository import find_contributor
from store.credentials import Credentials
from store.permissions import actions_of


@dataclass(frozen=True)
class Owner:
    user_id: str
    username: str | None


def active_contributor(db, map_id: str, credentials: Credentials) -> Contributor | None:
    contributor = find_contributor(db, map_id, credentials)

    return contributor if contributor is not None and contributor.removed_at is None else None


def role_in_map(db, map_id: str, owner_id: str, credentials: Credentials) -> Owner | Contributor:
    if credentials.user_id is not None and credentials.user_id == owner_id:
        return Owner(user_id=credentials.user_id, username=credentials.username)

    contributor = active_contributor(db, map_id, credentials)

    if contributor is not None:
        return contributor

    # A session gets 404 for a map that is not theirs, as v1 does; a contributor gets 403
    raise NotAuthorized if credentials.contributor_secret is not None else MapNotFound


def person_in_map(db, map_id: str, owner_id: str, credentials: Credentials, action: str) -> Owner | Contributor:
    """
    Who does the action (see store.permissions) with points or media of the
    map: a person with a role in it that allows the action counts as its
    owner; anyone else, as role_in_map tells. A role that does not allow it
    is not authorized.
    """
    user_id = credentials.user_id
    if user_id is not None and user_id != owner_id and credentials.contributor_secret is None:
        member = db.get(MapMember, (map_id, user_id))
        if member is not None:
            if action not in actions_of(member.role):
                raise NotAuthorized
            return Owner(user_id=user_id, username=credentials.username)
    return role_in_map(db, map_id, owner_id, credentials)
