import { useCallback, useEffect, useMemo, useState } from "react";

import { useTagsApi } from "../Tags";

/**
 * The map as the messages page reads it, with the words of its options as
 * they were changed from the rules while the page is open: the map was read
 * once, and the rules show what the options say.
 *
 * Changing the words of an option is changing the option, the same one the
 * tags of the map show: the API takes the whole list of values of a key.
 *
 * @returns {array} [mapData, saveWords]; saveWords(key, value, words) answers
 *   whether the API took it
 */
export default function useEditedKeys(mapData) {
    const { updateKey } = useTagsApi();
    const [saved, setSaved] = useState({});

    // The keys of a map read again are the ones the API has
    useEffect(() => setSaved({}), [mapData.keys]);

    const withSaved = useMemo(
        () => Array.isArray(mapData.keys) ?
            { ...mapData, keys: mapData.keys.map((key) => saved[key.id] || key) } : mapData,
        [mapData, saved],
    );

    const saveWords = useCallback(async (key, value, words) => {
        const current = (withSaved.keys || []).find((item) => item.id === key.id) || key;
        const values = current.values.map((item) => item.id === value.id ? { ...item, words } : item);
        const answer = await updateKey(mapData.id, key.id, { values });
        if (!answer) return false;
        setSaved((keys) => ({ ...keys, [answer.id]: answer }));
        return true;
    }, [updateKey, withSaved.keys, mapData.id]);

    return [withSaved, saveWords];
}
