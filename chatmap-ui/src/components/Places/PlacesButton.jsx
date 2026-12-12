import { FormattedMessage } from "react-intl";

import SlButton from "@shoelace-style/shoelace/dist/react/button/index.js";
import SlIcon from "@shoelace-style/shoelace/dist/react/icon/index.js";

import { usesKeys } from "../Tags";

export default function PlacesButton({ data, open, onToggle }) {
    if (!usesKeys(data)) return null;
    const count = (data.features || []).filter((feature) => feature.properties.place && !feature.properties.removed).length;

    return (
        <SlButton className="placesButton" size="small" aria-pressed={open} onClick={() => onToggle && onToggle()}>
            <SlIcon name="list-ul" slot="prefix" />
            <FormattedMessage id="app.places.button" defaultMessage="Places · {count}" values={{ count }} />
        </SlButton>
    );
}
