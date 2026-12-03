from fastapi import HTTPException

from results.error import (
    AlreadyLinked,
    ArchivedValue,
    InvalidMember,
    InvalidRule,
    InvalidTagValue,
    KeyInUse,
    KeyNameTaken,
    MapNotFound,
    MapNotLive,
    MessageDismissed,
    MessageLinked,
    NotAuthorized,
    PlaceNameTaken,
    PointHasHistory,
    PointNotHidden,
    StoreUnavailable,
    TooManyKeys,
    TooManyPlaces,
    TooManyRules,
    UnknownGroup,
    UnknownKey,
    UnknownMember,
    UnknownMessage,
    UnknownPoint,
    UnknownRule,
    UnknownSuggestion,
    UnknownTagChange,
    UnknownValue,
    ValueInUse,
)
from store.group_messages_store import MAX_GROUP_PLACES

# What each error of the tag and message stores means over HTTP
ERRORS = {
    NotAuthorized: (403, "Not authorized."),
    MapNotFound: (404, "Map not found."),
    UnknownGroup: (404, "Chat group not found."),
    MapNotLive: (409, "Only a live map listens to chat groups."),
    UnknownMessage: (404, "Message not found."),
    UnknownPoint: (404, "Point not found."),
    PointNotHidden: (409, "Hide the point from the map before deleting it."),
    PointHasHistory: (409, "The point has a history: it can only be hidden."),
    PlaceNameTaken: (409, "A place of this map already has that name."),
    UnknownMember: (404, "That person is not in the map."),
    MessageDismissed: (409, "The message is dismissed."),
    MessageLinked: (409, "A message linked to a point cannot be dismissed: its links are undone first."),
    AlreadyLinked: (409, "The message already gives that value to the point."),
    UnknownRule: (404, "Rule not found."),
    UnknownSuggestion: (404, "The message has no suggestion."),
    TooManyRules: (409, "The map has as many rules as it can take."),
    UnknownKey: (404, "Key not found."),
    UnknownValue: (404, "Value not found."),
    UnknownTagChange: (404, "Change not found."),
    KeyNameTaken: (409, "The map already has a key with that name."),
    KeyInUse: (409, "A key that was given to points cannot be removed, only archived."),
    ValueInUse: (409, "A value some points have cannot be removed, only archived."),
    ArchivedValue: (409, "The value is archived."),
    TooManyKeys: (409, "The map has as many keys as it can take."),
    TooManyPlaces: (422, f"A chat group is about {MAX_GROUP_PLACES} places at most."),
    StoreUnavailable: (503, "Storage unavailable."),
}


async def call_store(store_call):
    """Await a call to a tag or message store, telling its errors over HTTP."""
    try:
        return await store_call
    except (InvalidTagValue, InvalidRule, InvalidMember) as error:
        raise HTTPException(status_code=422, detail=error.reason)
    except tuple(ERRORS) as error:
        status_code, detail = ERRORS[type(error)]
        raise HTTPException(status_code=status_code, detail=detail)
