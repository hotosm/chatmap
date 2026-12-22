import { useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import SlIcon from "@shoelace-style/shoelace/dist/react/icon/index.js";

import { MAX_VALUE_WORDS, MAX_VALUE_WORD_LENGTH } from "../Tags";
import { Values } from "./ConditionGroup.jsx";
import PlaceNames from "./PlaceNames.jsx";
import { automaticRows, placesOf } from "./messages.js";
import { CONTAINS, CONTENT } from "./rules.js";

// The words and names shown before "+3"
const SHOWN = 3;
const SHOWN_PLACES = 2;
const PLACES = "places";

// The words of an option, to change: pills to remove and one to add, saved or not saved at all
function WordsEditor({ words, onSave, onCancel }) {
    const [current, setCurrent] = useState(words);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);

    const save = async () => {
        setBusy(true);
        const saved = await onSave(current);
        setBusy(false);
        setFailed(!saved);
    };

    return (
        <div className="autoRule__editor">
            <Values
                condition={{ field: CONTENT, operator: CONTAINS, values: current }}
                groups={[]}
                max={MAX_VALUE_WORDS}
                maxLength={MAX_VALUE_WORD_LENGTH}
                onChange={(condition) => setCurrent(condition.values)}
            />
            <p className="autoRule__hint">
                <FormattedMessage
                    id="app.rules.autoWordsHint"
                    defaultMessage="Color, description and expiry of the option are set in the tags of the map."
                />
            </p>
            { failed &&
                <p className="messagesInbox__error" role="alert">
                    <FormattedMessage id="app.messages.notSaved" defaultMessage="Couldn't save. Try again." />
                </p>
            }
            <div className="autoRule__buttons">
                <button type="button" className="pill pill--on" disabled={busy || current.length === 0} onClick={save}>
                    <FormattedMessage id="app.rules.autoSave" defaultMessage="Save" />
                </button>
                <button type="button" className="pill pill--outline" disabled={busy} onClick={onCancel}>
                    <FormattedMessage id="app.dialog.confirm.cancel" defaultMessage="Cancel" />
                </button>
            </div>
        </div>
    );
}

// The other names of the places, one place at a time: each is saved as it changes
function PlacesEditor({ places, onClose }) {
    const [pointId, setPointId] = useState(null);

    return (
        <div className="autoRule__editor">
            <p className="autoRule__hint">
                <FormattedMessage
                    id="app.rules.autoPickPlace"
                    defaultMessage="Pick a place to see and change the other names it has in chats."
                />
            </p>
            <ul className="autoRule__places">
                { places.map((place) =>
                    <li key={place.id}>
                        <button
                            type="button"
                            className={`pill ${place.id === pointId ? "pill--on" : "pill--outline"}`}
                            aria-pressed={place.id === pointId}
                            onClick={() => setPointId(place.id === pointId ? null : place.id)}
                        >
                            <bdi>{place.name}</bdi>
                        </button>
                    </li>
                )}
            </ul>
            { pointId && <PlaceNames pointId={pointId} /> }
            <div className="autoRule__buttons">
                <button type="button" className="pill pill--outline" onClick={onClose}>
                    <FormattedMessage id="app.rules.autoDone" defaultMessage="Done" />
                </button>
            </div>
        </div>
    );
}

// One rule: what it is, what it does and, open, how to change it
function Row({ dot, name, keyName, words, more, effect, open, onToggle, children }) {
    return (
        <li className="autoRule">
            <div className="autoRule__row">
                <div className="autoRule__main">
                    <div className="autoRule__head">
                        { dot }
                        <strong className="autoRule__name"><bdi>{name}</bdi></strong>
                        { keyName && <span className="autoRule__key"><bdi>{keyName}</bdi></span> }
                        { words.map((word) =>
                            <span key={word} className="pill pill--outline autoRule__word"><bdi>{word}</bdi></span>
                        )}
                        { more && <span className="autoRule__more">{more}</span> }
                    </div>
                    <p className="autoRule__effect">{effect}</p>
                </div>
                <button type="button" className="pill pill--outline autoRule__edit" aria-expanded={open} onClick={onToggle}>
                    <SlIcon name="pencil" />
                    <FormattedMessage id="app.rules.edit" defaultMessage="Edit" />
                </button>
            </div>
            { open && children }
        </li>
    );
}

/**
 * The rules the tags and the places of a map make by themselves: an option
 * with words suggests itself for the place a line names, and a place with a
 * name suggests itself when a line says it. They were never listed and
 * nobody knew why a message was suggested; here they are, each one to read
 * and to change in its place, on the data it comes from.
 *
 * @param {object} mapData The map, with its points and keys
 * @param {array} keys The keys with a list, as linkableKeys gives them
 * @param {function} onSaveWords Changes the words of an option: (key, value, words), answers whether it saved
 */
export default function AutomaticRules({ mapData, keys, onSaveWords }) {
    const intl = useIntl();
    const [editing, setEditing] = useState(null);
    const rows = automaticRows(keys);
    const places = placesOf(mapData.features, null);
    if (rows.length === 0 && places.length === 0) return null;

    const toggle = (id) => setEditing(editing === id ? null : id);
    // The name of the tag shows only when there is more than one to tell apart
    const named = new Set(rows.map(({ key }) => key.id)).size > 1;

    return (
        <section className="autoRules" aria-labelledby="autoRules-title">
            <header className="autoRules__header">
                <h3 id="autoRules-title" className="autoRules__title">
                    <FormattedMessage id="app.rules.auto" defaultMessage="Automatic rules" />
                </h3>
                <span className="autoRules__origin">
                    <FormattedMessage id="app.rules.autoOrigin" defaultMessage="Made from Tags and Places" />
                </span>
            </header>
            <p className="rulesPanel__help">
                <FormattedMessage
                    id="app.rules.autoHelp"
                    defaultMessage="They appear by themselves when you add words to an option or name a place. You can change them here: it is the same option and the same place."
                />
            </p>

            <ul className="autoRules__list">
                { rows.map(({ key, value }) =>
                    <Row
                        key={value.id}
                        dot={<span
                            className={`autoRule__dot ${value.color ? "" : "autoRule__dot--none"}`}
                            style={value.color ? { backgroundColor: value.color } : undefined}
                        />}
                        name={value.value}
                        keyName={named ? key.key : null}
                        words={value.words.slice(0, SHOWN)}
                        more={value.words.length > SHOWN ? `+${value.words.length - SHOWN}` : null}
                        effect={intl.formatMessage({
                            id: "app.rules.autoEffect",
                            defaultMessage: "When a line names a place and one of these words, suggests “{name}” for it.",
                        }, { name: value.value })}
                        open={editing === value.id}
                        onToggle={() => toggle(value.id)}
                    >
                        <WordsEditor
                            words={value.words}
                            onSave={async (words) => {
                                const saved = await onSaveWords(key, value, words);
                                if (saved) setEditing(null);
                                return saved;
                            }}
                            onCancel={() => setEditing(null)}
                        />
                    </Row>
                )}
                { places.length > 0 &&
                    <Row
                        dot={<SlIcon name="geo-alt" className="autoRule__placeIcon" />}
                        name={intl.formatMessage({ id: "app.rules.autoPlaces", defaultMessage: "Place names" })}
                        words={places.slice(0, SHOWN_PLACES).map((place) => place.name)}
                        more={places.length > SHOWN_PLACES ? intl.formatMessage({
                            id: "app.rules.autoMorePlaces",
                            defaultMessage: "{count, plural, one {+# place} other {+# places}}",
                        }, { count: places.length - SHOWN_PLACES }) : null}
                        effect={intl.formatMessage({
                            id: "app.rules.autoPlacesEffect",
                            defaultMessage: "When a line mentions the name of a place, suggests that place.",
                        })}
                        open={editing === PLACES}
                        onToggle={() => toggle(PLACES)}
                    >
                        <PlacesEditor places={places} onClose={() => setEditing(null)} />
                    </Row>
                }
            </ul>
        </section>
    );
}
