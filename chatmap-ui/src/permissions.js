/**
 * What a person can do in a map, as the API tells it: the map read from
 * /map/{id} has `role` (owner, admin, validator, viewer or none) and
 * `actions`, what that role lets them do (store/permissions.py of the API).
 * The UI only asks here, so what each role can do is decided in one place,
 * the API; the UI does not know the roles.
 */

// The map, its places and what they show, their history without the messages, its exports
export const SEE = "see";
// The texts of the messages of its groups
export const READ_MESSAGES = "read_messages";
// Link messages, dismiss them, answer what they suggest, give or undo values by hand
export const REVIEW = "review";
export const CREATE_PLACES = "create_places";
// Take places out, their other names, their free tags
export const EDIT_PLACES = "edit_places";
// The keys and their words, the rules, the places of each group, how long messages are kept
export const CONFIGURE = "configure";
// Add and take out the people of the map, invite contributors of the app
export const MANAGE_PEOPLE = "manage_people";
// The map itself: its name, its sharing, the phone and groups it listens to, its bot, removing it
export const OWN = "own";

/**
 * Whether the person can do the action in the map. A map read from an API
 * without roles has no `actions`: then its owner can do everything, anyone
 * else nothing, as before.
 */
export const can = (mapData, action) =>
    Array.isArray(mapData?.actions) ? mapData.actions.includes(action) : Boolean(mapData?.owner);

/**
 * The role someone has in a map of their list of maps when it is not theirs
 * ("admin", "validator", "viewer"), or null when it is theirs or the API does not say.
 */
export const sharedRole = (map) => (map?.role && map.role !== "owner" ? map.role : null);
