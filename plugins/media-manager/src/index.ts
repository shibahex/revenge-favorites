import { logger } from "@vendetta";
import { registerCommand } from "@vendetta/commands";
import { React, ReactNative as RN } from "@vendetta/metro/common";
import { showToast } from "@vendetta/ui/toasts";

import { favoritesChannel, getChannelFavs, reloadChannel, setFavoritesChannel, startChannel, stopChannel } from "./channel";
import { setFullHint } from "./data";
import { openPage, refreshFavs } from "./discord";
import { discordFull, startPhoneSync, stopPhoneSync, syncNow } from "./phoneSync";
import { Manager } from "./pages/Manager";

import { patchMessageSheet, unpatchAll } from "./sheet";
import Settings from "./Settings";

let unregister: (() => void) | null = null;
let unregisterChannel: (() => void) | null = null;
let unregisterSync: (() => void) | null = null;
let offAppState: (() => void) | null = null;

export default {
    onLoad() {
        try {
            patchMessageSheet();
            // coming back to Discord (e.g. after favoriting on the PC): get the latest favorites
            const sub = RN.AppState?.addEventListener?.("change", (state: string) => { if (state === "active") refreshFavs(); });
            offAppState = () => sub?.remove?.();
            setTimeout(() => refreshFavs(), 4000);
            // favorites channel + sync with the PC
            setFullHint(discordFull);
            startChannel();
            startPhoneSync();
        } catch (e) {
            logger.error("[Media Manager] failed to start", e);
        }
        try {
            unregisterChannel = registerCommand({
                name: "favchannel",
                displayName: "favchannel",
                description: "Use this channel as your Media Manager favorites channel (or stop using it)",
                displayDescription: "Use this channel as your Media Manager favorites channel (or stop using it)",
                options: [],
                applicationId: "-1",
                inputType: 1,
                type: 1,
                execute(_args: any[], ctx: any) {
                    const id = ctx?.channel?.id;
                    if (!id) return;
                    const off = favoritesChannel() === id;
                    setFavoritesChannel(off ? "" : id);
                    if (!off) syncNow();
                    showToast(off ? "Stopped using this channel for favorites" : "Favorites channel set. Syncing with the PC through it.");
                }
            } as any);
        } catch (e) {
            logger.error("[Media Manager] /favchannel command failed", e);
        }
        try {
            unregisterSync = registerCommand({
                name: "favsync",
                displayName: "favsync",
                description: "Read your favorites channel again and sync tags + folders with the PC",
                displayDescription: "Read your favorites channel again and sync tags + folders with the PC",
                options: [],
                applicationId: "-1",
                inputType: 1,
                type: 1,
                execute() {
                    if (!favoritesChannel()) return void showToast("No favorites channel. Type /favchannel in the channel you want.");
                    showToast("Reading your favorites channel…");
                    reloadChannel().then(() => {
                        syncNow();
                        showToast(`Read ${getChannelFavs().length} channel favorites. Syncing tags…`);
                    }, e => showToast(`Couldn't read the favorites channel: ${e?.message ?? e}`));
                }
            } as any);
        } catch (e) {
            logger.error("[Media Manager] /favsync command failed", e);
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
        stopChannel();
        stopPhoneSync();
        unregisterChannel?.();
        unregisterChannel = null;
        unregisterSync?.();
        unregisterSync = null;
        offAppState?.();
        offAppState = null;
        unregister?.();
        unregister = null;
    },
    settings: Settings
};
