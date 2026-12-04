// Everything that touches Discord's internals lives here, so a Discord update breaks one file.

import { logger } from "@vendetta";
import { findByProps, findByStoreName } from "@vendetta/metro";
import { showToast } from "@vendetta/ui/toasts";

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

/**
 * Opens a full-screen page rendered by `render`, through Revenge's custom page route.
 * Pass `navigation` (from NavigationNative.useNavigation) when called from a settings screen.
 */
export function openPage(title: string, render: () => any, navigation?: Any) {
    const params = { title, render };
    const attempts: [string, () => void][] = [];
    if (navigation?.push) attempts.push(["screen push", () => navigation.push("BUNNY_CUSTOM_PAGE", params)]);
    const root = (() => {
        try { return findByProps("getRootNavigationRef")?.getRootNavigationRef?.(); } catch { return null; }
    })();
    if (root?.navigate) {
        attempts.push(["root BUNNY_CUSTOM_PAGE", () => root.navigate("BUNNY_CUSTOM_PAGE", params)]);
        attempts.push(["root VendettaCustomPage", () => root.navigate("VendettaCustomPage", params)]);
    }
    const errors: string[] = [];
    for (const [name, go] of attempts) {
        try {
            go();
            return;
        } catch (e: any) {
            errors.push(`${name}: ${e?.message ?? e}`);
        }
    }
    logger.error("[Media Manager] couldn't open page", errors);
    showToast(`Couldn't open ${title}${errors.length ? ` (${errors[0]})` : " (no navigation found)"}`);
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

/* ---------- picking a file ---------- */

/** Lets you pick a file with Android's file picker and returns its text, or null if cancelled. */
export async function pickTextFile(): Promise<string | null> {
    const picker = findByProps("getDocumentAsync") as Any;
    if (typeof picker?.getDocumentAsync !== "function") throw new Error("File picking isn't available on this Discord version, use the clipboard instead");
    const res = await picker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true, multiple: false });
    if (!res || res.canceled || res.type === "cancel") return null;
    const uri: string | undefined = res.assets?.[0]?.uri ?? res.uri;
    if (!uri) return null;
    const fs = findByProps("readAsStringAsync") as Any;
    if (typeof fs?.readAsStringAsync === "function") return fs.readAsStringAsync(uri);
    return (await fetch(uri)).text();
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
