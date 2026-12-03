/**
 * The tabs of the dashboard of a map on a phone: its map and the messages of
 * its groups. The settings of the design have no page of their own yet, so
 * they are not a tab. With one tab there is nowhere to go: no tab bar.
 *
 * @param {string} mapId The map
 * @param {boolean} withMessages Whether its messages are shown (see messagesOn)
 * @param {string} path The path of the current page, to know which tab it is
 * @param {boolean} withPlaces Whether the page has the list of places: the map page, on the dashboard
 * @param {boolean} placesOpen Whether that list is open: its tab opens and closes it, it is not a page
 * @returns {object[]} {id, path, icon, active}, {id, icon, active, toggle} for the list, or none
 */
export const mapTabs = ({ mapId, withMessages, path, withPlaces = false, placesOpen = false }) => {
    if (!mapId) return [];
    const map = `/map/${mapId}`;
    const tabs = [{ id: "map", path: map, icon: "map", active: path === map && !(withPlaces && placesOpen) }];
    if (withPlaces) tabs.push({ id: "places", icon: "list-ul", active: placesOpen, toggle: true });
    if (withMessages) {
        const messages = `${map}/messages`;
        tabs.push({ id: "messages", path: messages, icon: "chat-square-text", active: path === messages });
    }
    return tabs.length < 2 ? [] : tabs;
};
