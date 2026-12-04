// Everything that touches Discord's internals lives here, so a Discord update breaks one file.

import { logger } from "@vendetta";
import { findByProps, findByStoreName } from "@vendetta/metro";

type Any = Record<string, any>;

export const UserStore = findByStoreName("UserStore") as Any;
export const SelectedChannelStore = findByStoreName("SelectedChannelStore") as Any;
export const UserSettingsProtoStore = findByStoreName("UserSettingsProtoStore") as Any;
export const MessageStore = findByStoreName("MessageStore") as Any;

export const currentUser = (): Any | undefined => UserStore?.getCurrentUser?.();
export const currentUserId = (): string => currentUser()?.id ?? "";

/* ---------- Discord favorites (the synced "favoriteGifs" setting) ---------- */

export interface FavRecord { format?: number; src?: string; width?: number; height?: number; order?: number; }

export function discordFavs(): Record<string, FavRecord> {
    return UserSettingsProtoStore?.frecencyWithoutFetchingLatest?.favoriteGifs?.gifs ?? {};
}

function frecencyActions(): Any | undefined {
    return findByProps("FrecencyUserSettingsActionCreators")?.FrecencyUserSettingsActionCreators
        ?? findByProps("updateAsync", "loadIfNecessary");
}

export function updateFavs(fn: (proto: Any) => void) {
    const actions = frecencyActions();
    if (typeof actions?.updateAsync !== "function") throw new Error("Discord's favorites API wasn't found");
    // 0 = INFREQUENT_USER_ACTION
    return actions.updateAsync("favoriteGifs", fn, 0);
}

export function onFavsChange(fn: () => void) {
    UserSettingsProtoStore?.addChangeListener?.(fn);
    return () => UserSettingsProtoStore?.removeChangeListener?.(fn);
}

/* ---------- sending ---------- */

export function sendToCurrentChannel(content: string) {
    const channelId = SelectedChannelStore?.getChannelId?.();
    if (!channelId) throw new Error("Open a chat first");
    const actions = findByProps("sendMessage", "receiveMessage") as Any;
    return actions.sendMessage(channelId, { content, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] });
}

/* ---------- navigation / sheets ---------- */

/** Opens a full-screen page rendered by `render` (Revenge's custom page route). */
export function openPage(title: string, render: () => any) {
    const nav = findByProps("getRootNavigationRef")?.getRootNavigationRef?.();
    if (!nav) throw new Error("Navigation wasn't found");
    nav.navigate("VendettaCustomPage", { title, render });
}

export function goBack() {
    try {
        findByProps("getRootNavigationRef")?.getRootNavigationRef?.()?.goBack?.();
    } catch { }
}

export function hideActionSheet() {
    const sheets = findByProps("openLazy", "hideActionSheet") as Any;
    // Android opens the message sheet under its own key; close that and whatever is on top
    for (const key of ["MessageLongPressActionSheet", undefined]) {
        try { sheets?.hideActionSheet?.(key); } catch { }
    }
}

export interface SheetOption { label: string; onPress(): void; isDestructive?: boolean; }

/** A simple list of choices from the bottom of the screen. */
export function showOptions(title: string, options: SheetOption[]) {
    const sheets = findByProps("showSimpleActionSheet") as Any;
    if (typeof sheets?.showSimpleActionSheet === "function") {
        sheets.showSimpleActionSheet({ key: "MediaManagerOptions", header: { title, onClose: hideActionSheet }, options });
        return;
    }
    throw new Error("Action sheets weren't found");
}

/* ---------- saving to the phone ---------- */

/** Saves media to the phone's gallery the same way Discord's own "Save" button does. */
export async function saveToPhone(url: string, video: boolean) {
    const type = video ? 1 : 0;
    const mod = findByProps("downloadMediaAsset") as Any;
    if (typeof mod?.downloadMediaAsset === "function") return mod.downloadMediaAsset(url, type);
    const native = (globalThis as Any).nativeModuleProxy ?? {};
    for (const name of ["MediaManager", "DCDMediaManager", "RTNMediaManager"]) {
        if (typeof native[name]?.downloadMediaAsset === "function") return native[name].downloadMediaAsset(url, type);
    }
    logger.warn("[Media Manager] no media save API found");
    throw new Error("Saving isn't supported on this Discord version");
}
