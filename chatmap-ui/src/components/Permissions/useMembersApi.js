import { useCallback } from "react";

import { useConfigContext } from "../../context/ConfigContext.jsx";
import { apiV2, request, send, sendWithStatus } from "../../utils/apiV2.js";

/**
 * The people of a map in the API v2, and its general access in the v1.
 * Adding, changing and taking out answer with their status: the dialog
 * tells why it failed (see addFailure in members.js).
 */
export default function useMembersApi() {
    const { config } = useConfigContext();
    const api = apiV2(config.API_URL);

    // { owner_id, members: [{ user_id, label, role }] }, or null when they cannot be read
    const readMembers = useCallback((mapId) => request(`${api}/maps/${mapId}/members`), [api]);

    // Someone by the email of their HOT account; someone already in the map takes the role
    const addMember = useCallback(
        (mapId, email, role) => sendWithStatus("PUT", `${api}/maps/${mapId}/members`, { email, role }), [api],
    );

    const setRole = useCallback(
        (mapId, userId, role) => sendWithStatus("PUT", `${api}/maps/${mapId}/members`, { user_id: userId, role }), [api],
    );

    // Someone else, or oneself to leave the map
    const removeMember = useCallback(
        (mapId, userId) => sendWithStatus("DELETE", `${api}/maps/${mapId}/members/${encodeURIComponent(userId)}`), [api],
    );

    // Private ↔ public (anyone with the link sees it); answers { sharing }, or null
    const toggleSharing = useCallback(
        (mapId) => send("PUT", `${config.API_URL}/map/${mapId}/share/`), [config.API_URL],
    );

    return { readMembers, addMember, setRole, removeMember, toggleSharing };
}
