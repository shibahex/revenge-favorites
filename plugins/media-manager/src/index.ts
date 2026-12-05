import { logger } from "@vendetta";
import { registerCommand } from "@vendetta/commands";
import { React, ReactNative as RN } from "@vendetta/metro/common";

import { openPage, refreshFavs } from "./discord";
import { Manager } from "./pages/Manager";

import { patchMessageSheet, unpatchAll } from "./sheet";
import Settings from "./Settings";
import { startSync, stopSync } from "./tagSync";

let unregister: (() => void) | null = null;
let offAppState: (() => void) | null = null;

export default {
    onLoad() {
        try {
            patchMessageSheet();
            startSync();
            // coming back to Discord (e.g. after favoriting on the PC): get the latest favorites
            const sub = RN.AppState?.addEventListener?.("change", (state: string) => { if (state === "active") refreshFavs(); });
            offAppState = () => sub?.remove?.();
            setTimeout(() => refreshFavs(), 4000);
        } catch (e) {
            logger.error("[Media Manager] failed to start", e);
        }
        try {
            unregister = registerCommand({
                name: "manager",
                displayName: "manager",
                description: "Open the Media Manager",
                displayDescription: "Open the Media Manager",
                options: [],
                applicationId: "-1",
                inputType: 1,
                type: 1,
                execute() {
                    // let the command bar close first
                    setTimeout(() => openPage("Media Manager", () => React.createElement(Manager)), 200);
                }
            } as any);
        } catch (e) {
            logger.error("[Media Manager] /manager command failed", e);
        }
    },
    onUnload() {
        unpatchAll();
        offAppState?.();
        offAppState = null;
        stopSync();
        unregister?.();
        unregister = null;
    },
    settings: Settings
};
