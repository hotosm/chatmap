import { FormattedMessage } from "react-intl";

import SlButton from "@shoelace-style/shoelace/dist/react/button/index.js";
import SlIcon from "@shoelace-style/shoelace/dist/react/icon/index.js";

import { useConfigContext } from "../../context/ConfigContext.jsx";
import { CONFIGURE, can } from "../../permissions.js";
import { usesKeys } from "../Tags";
import { groupMessagesOn, messagesOn, rulesPage } from "./messages.js";

// The way from a map to its rules, for who configures it: the same page as the messages, opened on them
export default function RulesLink({ mapData, data }) {
    const { config } = useConfigContext();
    if (!groupMessagesOn(config) || !messagesOn(mapData, usesKeys(data)) || !can(mapData, CONFIGURE)) return null;

    return (
        <div className="map__options_live">
            <SlButton className="map__options_button" size="small" href={rulesPage(mapData.id)}>
                <SlIcon name="list-ul" slot="prefix" />
                <FormattedMessage id="app.rules.title" defaultMessage="Rules" />
            </SlButton>
        </div>
    );
}
