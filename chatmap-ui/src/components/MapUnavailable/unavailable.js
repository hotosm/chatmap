/**
 * Why a map cannot be shown, from what the API answered for it: it is
 * private and nobody is logged in (401), the account logged in has no
 * access (403), or there is no such map (404). null when it can be shown,
 * or when it failed for another reason.
 */
export const unavailable = (status) => ({ 401: "login", 403: "denied", 404: "missing" })[status] || null;
