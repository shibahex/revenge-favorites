import { logger } from "@vendetta";
import { registerCommand } from "@vendetta/commands";
import { React, ReactNative as RN } from "@vendetta/metro/common";
import { showToast } from "@vendetta/ui/toasts";

import { favoritesChannel, getChannelFavs, reloadChannel, setFavoritesChannel, startChannel, stopChannel } from "./channel";
import { startAppTags, stopAppTags } from "./appTags";
import { startSent, stopSent } from "./sent";
import { catchUp, channelLabel, isCopying, isDm, mirrorOf, parseChannel, removeMirror, setMirror, startDmSync, stopDmSync } from "./dmSync";
import { setFullHint } from "./data";
import { openPage, refreshFavs } from "./discord";
import { discordFull, startPhoneSync, stopPhoneSync, syncNow } from "./phoneSync";
import { Manager } from "./pages/Manager";

import { patchMessageSheet, unpatchAll } from "./sheet";
import Settings from "./Settings";

let unregister: (() => void) | null = null;
let unregisterChannel: (() => void) | null = null;
let unregisterSync: (() => void) | null = null;
let unregisterDms: (() => void) | null = null;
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
            startDmSync();
            startSent();
            startAppTags();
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
            const opt = (name: string, description: string, type: number) => ({ name, displayName: name, description, displayDescription: description, type, required: false });
            unregisterDms = registerCommand({
                name: "syncdms",
                displayName: "syncdms",
                description: "Copy this DM into a channel (your favorites channel by default) and keep copying new messages",
                displayDescription: "Copy this DM into a channel (your favorites channel by default) and keep copying new messages",
                options: [
                    opt("channel", "Channel id, #mention or link to copy into (default: your favorites channel)", 3),
                    opt("new_only", "Skip the history and only copy messages sent from now on", 5),
                    opt("stop", "Stop copying this DM (copies already made stay)", 5)
                ],
                applicationId: "-1",
                inputType: 1,
                type: 1,
                execute(args: any[], ctx: any) {
                    const get = (n: string) => args?.find?.((a: any) => a.name === n)?.value;
                    const dm = ctx?.channel?.id;
                    if (!dm || !isDm(dm)) return void showToast("/syncdms only works in DMs and group DMs");
                    const current = mirrorOf(dm);
                    if (get("stop")) {
                        if (!current) return void showToast("This DM isn't being copied");
                        removeMirror(dm);
                        return void showToast(`Stopped copying this DM (${current.copied} copied)`);
                    }
                    const raw = String(get("channel") ?? "").trim();
                    const target = raw ? parseChannel(raw) : favoritesChannel();
                    if (!target) return void showToast(raw ? "That isn't a channel id, #mention or link" : "No favorites channel: give a channel");
                    if (target === dm) return void showToast("That's this DM; pick another channel");
                    const fromNow = !!get("new_only");
                    if (current?.target === target && !fromNow) {
                        if (isCopying(dm)) return void showToast(`Still copying (${current.copied} so far)`);
                    } else {
                        setMirror(dm, target, fromNow);
                    }
                    if (fromNow) return void showToast(`New messages here will be copied to ${channelLabel(target)}`);
                    showToast(`Copying this DM to ${channelLabel(target)} slowly (a post every 15-20s, max 150 a day) so Discord doesn't flag it`);
                    let told = 0;
                    catchUp(dm, n => { if (n - told >= 100) showToast(`${told = n} copied so far…`); })
                        .then(n => showToast(`DM copy up to date${n ? `: ${n} copied` : ""}`))
                        .catch(e => showToast(`DM copy stopped: ${e?.message ?? e}`));
                }
            } as any);
        } catch (e) {
            logger.error("[Media Manager] /syncdms command failed", e);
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
        stopDmSync();
        stopSent();
        stopAppTags();
        unregisterDms?.();
        unregisterDms = null;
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
