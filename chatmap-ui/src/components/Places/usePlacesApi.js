import { useCallback } from "react";

import { useConfigContext } from "../../context/ConfigContext.jsx";
import { apiV2, sendWithStatus } from "../../utils/apiV2.js";

export default function usePlacesApi() {
    const { config } = useConfigContext();
    const api = apiV2(config.API_URL);

    const toggleHidden = useCallback(
        (pointId) => sendWithStatus("PUT", `${config.API_URL}/point/${pointId}/remove/`), [config.API_URL],
    );

    const deletePoint = useCallback((pointId) => sendWithStatus("DELETE", `${api}/points/${pointId}`), [api]);

    return { toggleHidden, deletePoint };
}
