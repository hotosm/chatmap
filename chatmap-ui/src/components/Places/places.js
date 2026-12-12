import { isExpired, tagsOf } from "../Tags/tags.js";

export const ALL = "all";
export const NONE = "none";
export const HIDDEN = "hidden";

const byName = (one, other) => one.name.localeCompare(other.name, undefined, { sensitivity: "base", numeric: true });

export const placeRows = (features, key, now = Date.now()) => (features || [])
    .filter((feature) => feature.properties.place && !feature.properties.removed)
    .map((feature) => {
        const [tag] = key ? tagsOf(feature.properties, key.id) : [];
        const value = tag ? (key.values || []).find((item) => item.id === tag.value_id) || null : null;
        const unknown = Boolean(value && isExpired(value, tag, now));
        return {
            id: feature.properties.id,
            feature,
            name: feature.properties.name || "",
            value: unknown ? null : value,
            unknown,
            since: tag ? tag.since || tag.confirmed_at || null : null,
        };
    })
    .sort(byName);

export const shownRows = (rows, shown) => {
    if (shown === ALL) return rows;
    if (shown === NONE) return rows.filter((row) => !row.value);
    return rows.filter((row) => row.value && row.value.id === shown);
};

export const hiddenRows = (features) => (features || [])
    .filter((feature) => feature.properties.removed)
    .map((feature) => ({
        id: feature.properties.id,
        feature,
        name: feature.properties.name || feature.properties.message || "",
        place: Boolean(feature.properties.place),
    }))
    .sort(byName);
