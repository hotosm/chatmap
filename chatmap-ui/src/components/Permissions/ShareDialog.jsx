import { useCallback, useEffect, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import SlDialog from "@shoelace-style/shoelace/dist/react/dialog/index.js";
import SlIcon from "@shoelace-style/shoelace/dist/react/icon/index.js";
import SlInput from "@shoelace-style/shoelace/dist/react/input/index.js";

import { useAuth } from "../../context/AuthContext.jsx";
import { MANAGE_PEOPLE, OWN, can } from "../../permissions.js";
import { PillSelect } from "../Messages/ConditionGroup.jsx";
import { DEFAULT_ROLE, ROLES, ROLE_HELP, addFailure, isEmail, mapLink } from "./members.js";
import useMembersApi from "./useMembersApi.js";
import "./permissions.css";

const FAILURES = {
    noAccount: {
        id: "app.permissions.noAccount",
        defaultMessage: "No HOT account uses that email. Ask them to sign up at login.hotosm.org, then add them here.",
    },
    loginDown: {
        id: "app.permissions.loginDown",
        defaultMessage: "That email cannot be looked up right now. Try again in a moment.",
    },
    notEmail: { id: "app.permissions.notEmail", defaultMessage: "That is not an email." },
    notAllowed: { id: "app.permissions.notAllowed", defaultMessage: "Your role in this map does not let you do that." },
    notSaved: { id: "app.messages.notSaved", defaultMessage: "It could not be saved. Try again." },
};

const roleName = (intl, role) => intl.formatMessage({ id: `app.roles.${role}`, defaultMessage: role });

// The first letter of how someone is told, in a circle of a color of their own
const COLORS = ["#2E7D6B", "#7A5BC7", "#C7772E", "#3C6FB0", "#B0476B", "#5C7A2E"];
function Avatar({ text, seed }) {
    const color = COLORS[[...(seed || "")].reduce((sum, char) => sum + char.charCodeAt(0), 0) % COLORS.length];
    return (
        <span className="shareDialog__avatar" style={{ backgroundColor: color }} aria-hidden="true">
            {(text || "?").trim().charAt(0).toUpperCase()}
        </span>
    );
}

// The roles as the options of a pill
function RoleSelect({ value, onChange, label }) {
    const intl = useIntl();
    return (
        <PillSelect value={value} onChange={onChange} label={label}>
            { ROLES.map((role) => <option key={role} value={role}>{roleName(intl, role)}</option>) }
        </PillSelect>
    );
}

/**
 * Who has access to a map and with what role: its owner and the people
 * added to it, and its general access (anyone with the link sees it, or only
 * them). Who can manage its people (its owner, an admin) adds people by the
 * email of their HOT account, changes their role and takes them out; only its
 * owner changes the general access. Each change is saved at once: Done only closes.
 *
 * @param {object} mapData The map, with its id, name and what the person can do (actions)
 * @param {string} sharing "private" or "public"
 * @param {function} onSharing Gets the new general access once saved
 */
export default function ShareDialog({ open, setOpen, mapData, sharing, onSharing }) {
    const intl = useIntl();
    const { user } = useAuth();
    const { readMembers, addMember, setRole, removeMember, toggleSharing } = useMembersApi();
    const mapId = mapData.id;
    const manages = can(mapData, MANAGE_PEOPLE);
    const owns = can(mapData, OWN);

    const [people, setPeople] = useState(null);
    const [failure, setFailure] = useState(null);
    const [email, setEmail] = useState("");
    const [role, setNewRole] = useState(DEFAULT_ROLE);
    const [busy, setBusy] = useState(false);
    // Who is about to be taken out, once confirmed
    const [removing, setRemoving] = useState(null);
    const [copied, setCopied] = useState(false);

    const read = useCallback(async () => {
        const found = manages ? await readMembers(mapId) : null;
        setPeople(found);
        if (manages && !found) setFailure("notSaved");
    }, [manages, mapId, readMembers]);

    useEffect(() => {
        if (!open) return;
        setFailure(null);
        setRemoving(null);
        setCopied(false);
        read();
    }, [open, read]);

    // Run a change; on a failure, say why and read the people again as the API has them
    async function run(call, apply) {
        setBusy(true);
        const { status, answer } = await call();
        setBusy(false);
        if (!answer) {
            setFailure(addFailure(status));
            read();
            return false;
        }
        setFailure(null);
        apply(answer);
        return true;
    }

    // The form has noValidate: what is not an email is told here, in the language of the app, not the browser's
    async function add(event) {
        event.preventDefault();
        const typed = email.trim();
        if (!isEmail(typed)) {
            setFailure("notEmail");
            return;
        }
        const added = await run(() => addMember(mapId, typed, role), (member) => setPeople((before) => ({
            ...before,
            members: [...before.members.filter((item) => item.user_id !== member.user_id), member],
        })));
        if (added) setEmail("");
    }

    const changeRole = (member, newRole) => run(() => setRole(mapId, member.user_id, newRole), (saved) =>
        setPeople((before) => ({
            ...before, members: before.members.map((item) => item.user_id === saved.user_id ? saved : item),
        })));

    async function remove(member) {
        const removed = await run(() => removeMember(mapId, member.user_id), () => setPeople((before) => ({
            ...before, members: before.members.filter((item) => item.user_id !== member.user_id),
        })));
        setRemoving(null);
        // Who leaves the map does not see it anymore
        if (removed && member.user_id === people.you) window.location.hash = "#/maps";
    }

    async function setGeneral(value) {
        if (value === sharing) return;
        setBusy(true);
        const saved = await toggleSharing(mapId);
        setBusy(false);
        if (!saved) {
            setFailure("notSaved");
            return;
        }
        setFailure(null);
        onSharing(saved.sharing);
    }

    async function copy() {
        try {
            await navigator.clipboard.writeText(mapLink(window.location.origin, mapId));
            setCopied(true);
        } catch {
            setCopied(false);
        }
    }

    const isPublic = sharing === "public";
    const you = intl.formatMessage({ id: "app.permissions.you", defaultMessage: "(you)" });

    return (
        <SlDialog
            className="shareDialog"
            open={open}
            onSlAfterHide={(event) => event.target === event.currentTarget && setOpen(false)}
        >
            <h2 slot="label" className="dialog__title">
                <FormattedMessage id="app.permissions.title" defaultMessage="Share «{name}»" values={{ name: mapData.name }} />
            </h2>

            { manages &&
                <form className="shareDialog__add" onSubmit={add} noValidate>
                    <div className="shareDialog__addRow">
                        <SlInput
                            className="shareDialog__email"
                            size="small"
                            pill
                            type="email"
                            value={email}
                            disabled={busy}
                            aria-label={intl.formatMessage({ id: "app.permissions.email", defaultMessage: "Email of their HOT account" })}
                            placeholder={intl.formatMessage({ id: "app.permissions.addByEmail", defaultMessage: "Add people by email" })}
                            onSlInput={(event) => { setEmail(event.target.value); setFailure(null); }}
                        />
                        <RoleSelect
                            value={role}
                            onChange={setNewRole}
                            label={intl.formatMessage({ id: "app.permissions.roleOfNew", defaultMessage: "Their role" })}
                        />
                        <button type="submit" className="pill pill--on" disabled={busy || !email.trim()}>
                            <FormattedMessage id="app.permissions.add" defaultMessage="Add" />
                        </button>
                    </div>
                    <p className="shareDialog__muted">
                        <strong>{roleName(intl, role)}</strong>: <FormattedMessage {...ROLE_HELP[role]} />
                    </p>
                </form>
            }

            { failure &&
                <p className="shareDialog__failure" role="alert">
                    <SlIcon name="exclamation-circle" />
                    <FormattedMessage {...FAILURES[failure]} />
                </p>
            }

            { manages && people &&
                <section>
                    <h3 className="shareDialog__section">
                        <FormattedMessage id="app.permissions.people" defaultMessage="People with access" />
                    </h3>
                    <ul className="shareDialog__people">
                        <li className="shareDialog__person">
                            <Avatar text={people.you === people.owner_id && user?.email ? user.email : "O"} seed={people.owner_id} />
                            <span className="shareDialog__who">
                                <span>
                                    { people.you === people.owner_id && user?.email ? user.email :
                                        <FormattedMessage id="app.permissions.whoMadeIt" defaultMessage="Who made the map" />
                                    }
                                    { people.you === people.owner_id && <> <span className="shareDialog__muted">{you}</span></> }
                                </span>
                            </span>
                            <span className="shareDialog__muted shareDialog__ownerRole">
                                <FormattedMessage id="app.roles.owner" defaultMessage="Owner" />
                            </span>
                            <span className="shareDialog__removeSpace" aria-hidden="true" />
                        </li>
                        { people.members.map((member) =>
                            <li key={member.user_id} className="shareDialog__person">
                                <Avatar text={member.label} seed={member.user_id} />
                                <span className="shareDialog__who">
                                    <span>
                                        {member.label}
                                        { member.user_id === people.you && <> <span className="shareDialog__muted">{you}</span></> }
                                    </span>
                                </span>
                                { removing === member.user_id ?
                                    <span className="shareDialog__confirm">
                                        <button type="button" className="pill pill--outline pill--danger" disabled={busy} onClick={() => remove(member)}>
                                            <FormattedMessage id="app.permissions.removeConfirm" defaultMessage="Remove access" />
                                        </button>
                                        <button type="button" className="pill pill--outline" disabled={busy} onClick={() => setRemoving(null)}>
                                            <FormattedMessage id="app.dialog.confirm.cancel" defaultMessage="Cancel" />
                                        </button>
                                    </span> :
                                    <>
                                        <RoleSelect
                                            value={member.role}
                                            onChange={(newRole) => changeRole(member, newRole)}
                                            label={intl.formatMessage(
                                                { id: "app.permissions.roleOf", defaultMessage: "Role of {who}" }, { who: member.label },
                                            )}
                                        />
                                        <button
                                            type="button"
                                            className="shareDialog__remove"
                                            disabled={busy}
                                            title={intl.formatMessage({ id: "app.permissions.remove", defaultMessage: "Remove from the map" })}
                                            aria-label={intl.formatMessage(
                                                { id: "app.permissions.removeWho", defaultMessage: "Remove {who} from the map" }, { who: member.label },
                                            )}
                                            onClick={() => setRemoving(member.user_id)}
                                        >
                                            <SlIcon name="person-dash" />
                                        </button>
                                    </>
                                }
                            </li>
                        )}
                    </ul>
                </section>
            }

            <section className="shareDialog__general">
                <h3 className="shareDialog__section">
                    <FormattedMessage id="app.permissions.general" defaultMessage="General access" />
                </h3>
                <div className="shareDialog__person shareDialog__person--general">
                    <span className={`shareDialog__avatar shareDialog__avatar--access ${isPublic ? "shareDialog__avatar--public" : ""}`} aria-hidden="true">
                        <SlIcon name={isPublic ? "globe" : "lock"} />
                    </span>
                    <span className="shareDialog__who">
                        { owns ?
                            <span className="pill pill--outline pill--caret">
                                <select
                                    className="pill__select"
                                    value={sharing}
                                    disabled={busy}
                                    aria-label={intl.formatMessage({ id: "app.permissions.general", defaultMessage: "General access" })}
                                    onChange={(event) => setGeneral(event.target.value)}
                                >
                                    <option value="private">
                                        {intl.formatMessage({ id: "app.permissions.private", defaultMessage: "Only the people added" })}
                                    </option>
                                    <option value="public">
                                        {intl.formatMessage({ id: "app.permissions.public", defaultMessage: "Anyone with the link" })}
                                    </option>
                                </select>
                            </span> :
                            <strong>
                                { isPublic ?
                                    <FormattedMessage id="app.permissions.public" defaultMessage="Anyone with the link" /> :
                                    <FormattedMessage id="app.permissions.private" defaultMessage="Only the people added" />
                                }
                            </strong>
                        }
                        <span className="shareDialog__muted shareDialog__explain">
                            { isPublic ?
                                <FormattedMessage id="app.permissions.publicHelp" defaultMessage="Can see the map, its places and their statuses. Not the messages." /> :
                                <FormattedMessage id="app.permissions.privateHelp" defaultMessage="Nobody else finds the map." />
                            }
                            { !owns && <> <FormattedMessage id="app.permissions.onlyOwner" defaultMessage="Only who made the map changes this." /></> }
                        </span>
                    </span>
                    { isPublic && <span className="shareDialog__muted">{roleName(intl, "viewer")}</span> }
                </div>
            </section>

            <div slot="footer" className="shareDialog__footer">
                <button type="button" className="pill pill--outline" onClick={copy}>
                    <SlIcon name={copied ? "check2" : "link-45deg"} />
                    { copied ?
                        <FormattedMessage id="app.permissions.copied" defaultMessage="Link copied" /> :
                        <FormattedMessage id="app.permissions.copy" defaultMessage="Copy link" />
                    }
                </button>
                <button type="button" className="pill pill--on" onClick={() => setOpen(false)}>
                    <FormattedMessage id="app.permissions.done" defaultMessage="Done" />
                </button>
            </div>
        </SlDialog>
    );
}
