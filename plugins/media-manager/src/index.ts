import { logger } from "@vendetta";

import { patchMessageSheet, unpatchAll } from "./sheet";
import Settings from "./Settings";

export default {
    onLoad() {
        try {
            patchMessageSheet();
        } catch (e) {
            logger.error("[Media Manager] failed to start", e);
        }
    },
    onUnload() {
        unpatchAll();
    },
    settings: Settings
};
