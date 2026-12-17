from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

from results.error import (
    AlreadyLinked,
    ArchivedValue,
    ContributorRemoved,
    InvalidCursor,
    InvalidMember,
    InvalidRule,
    InvalidTagValue,
    InvitationNotFound,
    KeyInUse,
    KeyNameTaken,
    MapNotFound,
    MapNotLive,
    MessageDismissed,
    MessageLinked,
    NotAuthorized,
    PlaceNameTaken,
    PointAlreadyHasMedia,
    PointHasHistory,
    PointNotHidden,
    StoreUnavailable,
    SurveyClosed,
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
    UnsupportedMediaType,
    ValueInUse,
)
from store.group_messages_store import MAX_GROUP_PLACES


class ApiError(HTTPException):
    def __init__(self, status_code: int, code: str, detail: str, headers: dict[str, str] | None = None):
        super().__init__(status_code=status_code, detail=detail, headers=headers)
        self.code = code


ERRORS = {
    NotAuthorized: (403, "not_authorized", "Not authorized."),
    MapNotFound: (404, "map_not_found", "Map not found."),
    InvitationNotFound: (404, "invitation_not_found", "Invitation not found."),
    ContributorRemoved: (403, "contributor_removed", "Contributor removed."),
    UnsupportedMediaType: (415, "unsupported_media_type", "Unsupported media type."),
    PointAlreadyHasMedia: (409, "media_already_attached", "Point already has media."),
    SurveyClosed: (409, "survey_closed", "Survey closed."),
    InvalidCursor: (422, "invalid_cursor", "Invalid cursor."),
    UnknownGroup: (404, "group_not_found", "Chat group not found."),
    MapNotLive: (409, "map_not_live", "Only a live map listens to chat groups."),
    UnknownMessage: (404, "message_not_found", "Message not found."),
    UnknownPoint: (404, "point_not_found", "Point not found."),
    PointNotHidden: (409, "point_not_hidden", "Hide the point from the map before deleting it."),
    PointHasHistory: (409, "point_has_history", "The point has a history: it can only be hidden."),
    PlaceNameTaken: (409, "place_name_taken", "A place of this map already has that name."),
    UnknownMember: (404, "member_not_found", "That person is not in the map."),
    MessageDismissed: (409, "message_dismissed", "The message is dismissed."),
    MessageLinked: (
        409, "message_linked", "A message linked to a point cannot be dismissed: its links are undone first.",
    ),
    AlreadyLinked: (409, "already_linked", "The message already gives that value to the point."),
    UnknownRule: (404, "rule_not_found", "Rule not found."),
    UnknownSuggestion: (404, "suggestion_not_found", "The message has no suggestion."),
    TooManyRules: (409, "too_many_rules", "The map has as many rules as it can take."),
    UnknownKey: (404, "key_not_found", "Key not found."),
    UnknownValue: (404, "value_not_found", "Value not found."),
    UnknownTagChange: (404, "change_not_found", "Change not found."),
    KeyNameTaken: (409, "key_name_taken", "The map already has a key with that name."),
    KeyInUse: (409, "key_in_use", "A key that was given to points cannot be removed, only archived."),
    ValueInUse: (409, "value_in_use", "A value some points have cannot be removed, only archived."),
    ArchivedValue: (409, "value_archived", "The value is archived."),
    TooManyKeys: (409, "too_many_keys", "The map has as many keys as it can take."),
    TooManyPlaces: (422, "too_many_places", f"A chat group is about {MAX_GROUP_PLACES} places at most."),
    StoreUnavailable: (503, "storage_unavailable", "Storage unavailable."),
}

INVALID = {
    InvalidTagValue: "invalid_tag_value",
    InvalidRule: "invalid_rule",
    InvalidMember: "invalid_member",
}


async def call_store(store_call):
    try:
        return await store_call
    except tuple(INVALID) as error:
        raise ApiError(status_code=422, code=INVALID[type(error)], detail=error.reason)
    except tuple(ERRORS) as error:
        status_code, code, detail = ERRORS[type(error)]
        raise ApiError(status_code=status_code, code=code, detail=detail)


async def api_error_response(request: Request, error: Exception) -> JSONResponse:
    if not isinstance(error, ApiError):
        raise error

    return JSONResponse(
        status_code=error.status_code,
        content={"code": error.code, "detail": error.detail},
        headers=error.headers,
    )
