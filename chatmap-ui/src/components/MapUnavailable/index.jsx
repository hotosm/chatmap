import { FormattedMessage } from "react-intl";
import { Link } from "react-router";

import SlIcon from "@shoelace-style/shoelace/dist/react/icon/index.js";

import { useConfigContext } from "../../context/ConfigContext.jsx";
import "./mapUnavailable.css";

// A map that cannot be shown: one line and one way on (see unavailable.js for why)

export { unavailable } from "./unavailable.js";

const SAYS = {
    login: { icon: "lock", id: "app.mapUnavailable.login", defaultMessage: "This map is private" },
    denied: { icon: "eye-slash", id: "app.mapUnavailable.denied", defaultMessage: "You do not have access to this map" },
    missing: { icon: "map", id: "app.mapUnavailable.missing", defaultMessage: "This map does not exist" },
};

export default function MapUnavailable({ reason }) {
    const { config } = useConfigContext();
    const { icon, ...title } = SAYS[reason];

    // As the rest of the app: to the login, and back to this map after it
    function logIn() {
        const returnTo = encodeURIComponent(window.location.href);
        window.location.href = `${config.LOGIN_URL}?return_to=${returnTo}`;
    }

    return (
        <main className="mapUnavailable">
            <span className="mapUnavailable__icon" aria-hidden="true">
                <SlIcon name={icon} />
            </span>
            <h2 className="mapUnavailable__title">
                <FormattedMessage {...title} />
            </h2>
            { reason === "login" ?
                <button type="button" className="pill pill--on mapUnavailable__action" onClick={logIn}>
                    <FormattedMessage id="app.mapUnavailable.logIn" defaultMessage="Log in" />
                </button> :
                <Link to="/maps" className="pill pill--outline mapUnavailable__action">
                    <FormattedMessage id="app.mapUnavailable.myMaps" defaultMessage="Go to my maps" />
                </Link>
            }
        </main>
    );
}
