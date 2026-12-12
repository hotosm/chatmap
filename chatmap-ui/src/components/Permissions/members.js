/**
 * The people of a map other than its owner, as the API v2 has them
 * (/maps/{id}/members): each with a role. What each role can do is decided
 * by the API (see permissions.js); here only what the dialog shows of it.
 */

// The roles someone added to a map can have, from the one that can do the most
export const ROLES = ["admin", "validator", "viewer"];

// The role a new person gets unless another is chosen: the one that can do the least
export const DEFAULT_ROLE = "viewer";

// What each role can do, in one line, so nobody has to learn a table
export const ROLE_HELP = {
    admin: {
        id: "app.permissions.help.admin",
        defaultMessage: "Can do everything except manage the phone and groups, or delete the map. Can add people, including admins.",
    },
    validator: {
        id: "app.permissions.help.validator",
        defaultMessage: "Can read messages, confirm changes and create places.",
    },
    viewer: {
        id: "app.permissions.help.viewer",
        defaultMessage: "Can view the map, statuses and history, but not messages.",
    },
};

// Something that looks like an email; the login of HOT says if it is an account
export const isEmail = (text) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((text || "").trim());

/**
 * Why someone could not be added, from the status the API answered: no HOT
 * account with that email (404), the login of HOT not answering (503, or the
 * API not answering at all), not an email (422), not allowed (403), or else.
 */
export const addFailure = (status) => ({
    404: "noAccount",
    503: "loginDown",
    0: "loginDown",
    422: "notEmail",
    403: "notAllowed",
})[status] || "notSaved";

// The link of the map to pass around: who opens it sees it if their role or the general access let them
export const mapLink = (origin, mapId) => `${origin}/#/map/${mapId}`;
