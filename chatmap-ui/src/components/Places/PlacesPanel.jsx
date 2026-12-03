import { useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import SlIcon from "@shoelace-style/shoelace/dist/react/icon/index.js";
import SlIconButton from "@shoelace-style/shoelace/dist/react/icon-button/index.js";

import BottomSheet from "../BottomSheet";
import usePhone from "../BottomSheet/usePhone.js";
import { PillSelect } from "../Messages/ConditionGroup.jsx";
import { ValueChip } from "../Tags";
import { colorKeyOf } from "../Tags/tags.js";
import { timeAgo } from "../TimeAgo";
import { EDIT_PLACES, can } from "../../permissions.js";
import { ALL, HIDDEN, NONE, hiddenRows, placeRows, shownRows } from "./places.js";
import usePlacesApi from "./usePlacesApi.js";
import "./places.css";

export default function PlacesPanel({ mapData, data, onChoose, onChange, onClose }) {
    const intl = useIntl();
    const phone = usePhone();
    const { toggleHidden, deletePoint } = usePlacesApi();
    const [shown, setShown] = useState(ALL);
    const [asking, setAsking] = useState(null);
    const [busy, setBusy] = useState(null);
    const [failed, setFailed] = useState(null);

    const now = Date.now();
    const key = colorKeyOf(data.keys, data.colorKey);
    const rows = placeRows(data.features, key, now);
    const hidden = can(mapData, EDIT_PLACES) ? hiddenRows(data.features) : [];
    const listed = shown === HIDDEN ? [] : shownRows(rows, shown);
    const count = (filter) => shownRows(rows, filter).length;
    const ago = (datetime) => {
        const time = timeAgo(datetime, now);
        return time ? intl.formatRelativeTime(time.value, time.unit, { numeric: "auto" }) : "";
    };

    const showAgain = async (row) => {
        setBusy(row.id); setFailed(null);
        const { answer } = await toggleHidden(row.id);
        setBusy(null);
        if (!answer) { setFailed({ id: row.id, why: "notSaved" }); return; }
        onChange && onChange();
    };
    const remove = async (row) => {
        setBusy(row.id); setFailed(null);
        const { status } = await deletePoint(row.id);
        setBusy(null); setAsking(null);
        if (status !== 204) { setFailed({ id: row.id, why: status === 409 ? "history" : "notSaved" }); return; }
        onChange && onChange();
    };

    const title = intl.formatMessage({ id: "app.places.all", defaultMessage: "All places ({count})" }, { count: rows.length });

    const content = <>
        <header className="placesList__header">
            <PillSelect
                value={shown}
                onChange={(value) => { setShown(value); setAsking(null); setFailed(null); }}
                label={intl.formatMessage({ id: "app.places.show", defaultMessage: "What the list shows" })}
            >
                <option value={ALL}>{title}</option>
                { key && (key.values || []).filter((value) => !value.archived).map((value) =>
                    <option key={value.id} value={value.id}>{`${value.value} (${count(value.id)})`}</option>
                )}
                <option value={NONE}>
                    {intl.formatMessage({ id: "app.places.none", defaultMessage: "Without a value ({count})" }, { count: count(NONE) })}
                </option>
                { hidden.length > 0 &&
                    <option value={HIDDEN}>
                        {intl.formatMessage({ id: "app.places.hidden", defaultMessage: "Hidden ({count})" }, { count: hidden.length })}
                    </option>
                }
            </PillSelect>
            { !phone &&
                <SlIconButton
                    name="x-lg"
                    label={intl.formatMessage({ id: "app.places.close", defaultMessage: "Close the list" })}
                    onClick={() => onClose && onClose()}
                />
            }
        </header>

        { shown !== HIDDEN && <>
            { rows.length === 0 &&
                <p className="pointMessages__muted placesList__empty">
                    <FormattedMessage id="app.places.empty" defaultMessage="This map has no places yet." />
                </p>
            }
            { rows.length > 0 && listed.length === 0 &&
                <p className="pointMessages__muted placesList__empty">
                    <FormattedMessage id="app.places.emptyShown" defaultMessage="No place shows that." />
                </p>
            }
            <ul className="placesList">
                { listed.map((row) =>
                    <li key={row.id}>
                        <button type="button" className="placesList__row" onClick={() => onChoose && onChoose(row.feature)}>
                            { row.value ?
                                <ValueChip value={row.value} className="placesList__value" /> :
                                <span className="pill pill--outline placesList__value">
                                    { row.unknown ?
                                        <FormattedMessage id="app.tags.unknown" defaultMessage="Unknown" /> :
                                        <FormattedMessage id="app.places.noValue" defaultMessage="No value" />
                                    }
                                </span>
                            }
                            <span className="placesList__name">{row.name}</span>
                            { row.since && <span className="pointMessages__muted placesList__ago">{ago(row.since)}</span> }
                        </button>
                    </li>
                )}
            </ul>
        </>}

        { shown === HIDDEN && <>
            <p className="pointMessages__muted placesList__help">
                <FormattedMessage id="app.places.hiddenHelp" defaultMessage="Hidden from the map. Their history stays." />
            </p>
            <ul className="placesList">
                { hidden.map((row) =>
                    <li key={row.id} className="placesList__hidden">
                        <span className="placesList__name">
                            {row.name}
                            { !row.place &&
                                <span className="pointMessages__muted"> · <FormattedMessage id="app.places.report" defaultMessage="Report" /></span>
                            }
                        </span>
                        { asking === row.id ?
                            <span className="placesList__ask">
                                <span className="pointMessages__muted">
                                    <FormattedMessage id="app.places.deleteAsk" defaultMessage="This can't be undone." />
                                </span>
                                <button type="button" className="pill pill--outline pill--danger" disabled={busy === row.id} onClick={() => remove(row)}>
                                    <FormattedMessage id="app.places.delete" defaultMessage="Delete for good" />
                                </button>
                                <button type="button" className="pill pill--outline" onClick={() => setAsking(null)}>
                                    <FormattedMessage id="app.dialog.confirm.cancel" defaultMessage="Cancel" />
                                </button>
                            </span> :
                            <span className="placesList__actions">
                                <button type="button" className="pill pill--outline" disabled={busy === row.id} onClick={() => showAgain(row)}>
                                    <SlIcon name="arrow-counterclockwise" />
                                    <FormattedMessage id="app.places.restore" defaultMessage="Show on the map" />
                                </button>
                                <button type="button" className="pill pill--outline pill--danger" disabled={busy === row.id} onClick={() => { setAsking(row.id); setFailed(null); }}>
                                    <SlIcon name="trash" />
                                    <FormattedMessage id="app.places.delete" defaultMessage="Delete for good" />
                                </button>
                            </span>
                        }
                        { failed && failed.id === row.id &&
                            <p className="messageLinker__notice messageLinker__notice--error" role="alert">
                                { failed.why === "history" ?
                                    <FormattedMessage id="app.places.deleteHistory" defaultMessage="It has a history: it can only stay hidden." /> :
                                    <FormattedMessage id="app.messages.notSaved" defaultMessage="It could not be saved. Try again." />
                                }
                            </p>
                        }
                    </li>
                )}
            </ul>
        </>}
    </>;

    const sheet = intl.formatMessage({ id: "app.places.tab", defaultMessage: "Places" });
    return phone ?
        <BottomSheet open title={sheet} label={sheet} onClose={() => onClose && onClose()} className="pointMessages--sheet">
            {content}
        </BottomSheet> :
        <aside className="pointMessages placesPanel" aria-label={title}>{content}</aside>;
}
