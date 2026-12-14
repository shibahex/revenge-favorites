// Everything that touches Discord's internals lives here, so a Discord update breaks one file.

import { logger } from "@vendetta";
import { findByProps, findByStoreName } from "@vendetta/metro";
import { FluxDispatcher, React, ReactNative as RN, stylesheet } from "@vendetta/metro/common";
import { semanticColors } from "@vendetta/ui";
import { showToast } from "@vendetta/ui/toasts";
import { isVideoUrl } from "./media";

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

/*
 * Discord only re-downloads your favorites when something asks for them (like opening the GIF
 * picker), so ones added on another device don't show up by themselves. This asks for the latest
 * (at most every 20s).
 */
let lastRefresh = 0;
let refreshing: Promise<void> = Promise.resolve();
export function refreshFavs(force = false): Promise<void> {
    if (!force && Date.now() - lastRefresh < 20_000) return refreshing;
    lastRefresh = Date.now();
    const actions = frecencyActions();
    refreshing = Promise.resolve()
        // not forced: a forced reload can replace favorites added a moment ago with an old copy
        .then(() => actions?.loadIfNecessary?.())
        .catch(e => logger.warn("[Media Manager] couldn't refresh favorites", e))
        .then(() => { });
    return refreshing;
}

export function onFavsChange(fn: () => void) {
    UserSettingsProtoStore?.addChangeListener?.(fn);
    return () => UserSettingsProtoStore?.removeChangeListener?.(fn);
}

/* ---------- sending ---------- */

/** Throws right away when there's no chat to send to, so the caller can say so before closing anything. */
export function currentChannelId(): string {
    const channelId = SelectedChannelStore?.getChannelId?.();
    if (!channelId) throw new Error("Open a chat first");
    return channelId;
}

function messageActions(): Any | undefined {
    for (const props of [["sendMessage", "receiveMessage"], ["sendMessage", "editMessage"], ["sendMessage", "sendBotMessage"]]) {
        const m = findByProps(...props) as Any;
        if (typeof m?.sendMessage === "function") return m;
    }
}

/** Resolves true once a message with this content shows up in the channel (Discord's own send adds it right away). */
function waitForMessage(channelId: string, content: string, ms: number): { seen: Promise<boolean>; stop(): void; } {
    let done: (v: boolean) => void = () => { };
    const seen = new Promise<boolean>(r => { done = r; });
    const onCreate = (e: Any) => {
        const m = e?.message;
        if (m?.channel_id === channelId && m?.content === content && m?.author?.id === currentUserId()) finish(true);
    };
    const timer = setTimeout(() => finish(false), ms);
    function finish(v: boolean) {
        clearTimeout(timer);
        try { FluxDispatcher.unsubscribe("MESSAGE_CREATE", onCreate); } catch { }
        done(v);
    }
    FluxDispatcher.subscribe("MESSAGE_CREATE", onCreate);
    return { seen, stop: () => finish(false) };
}

/* ---------- Discord's API ---------- */

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function httpClient(): Any | undefined {
    const m = (findByProps("getAPIBaseURL", "get") ?? findByProps("HTTP")?.HTTP) as Any;
    return typeof m?.get === "function" && typeof m?.post === "function" ? m : undefined;
}

/**
 * Calls Discord's API through Discord's own request client, so requests carry the same headers
 * (super properties, locale, etc.) as the app's own. Plain fetch with the token looks like a
 * selfbot to Discord's spam checks, so it's only the last resort.
 */
export async function discordApi(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, query?: Record<string, string>): Promise<any> {
    const http = httpClient();
    if (http) {
        const fn = http[method === "DELETE" ? "del" : method.toLowerCase()];
        try {
            const res = await fn.call(http, { url: path, body, query, oldFormErrors: true });
            return res?.body ?? null;
        } catch (e: any) {
            const status = e?.status ?? e?.statusCode;
            throw new Error(status ? `Discord said ${status}` : String(e?.message ?? e));
        }
    }
    logger.warn("[Media Manager] Discord's request client wasn't found, using fetch");
    const token = (findByProps("getToken") as Any)?.getToken?.();
    if (!token) throw new Error("not logged in");
    const qs = query ? "?" + Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&") : "";
    for (let tries = 0; ; tries++) {
        const res = await fetch(`https://discord.com/api/v9${path}${qs}`, {
            method,
            headers: { Authorization: token, ...(body ? { "Content-Type": "application/json" } : {}) },
            body: body ? JSON.stringify(body) : undefined
        });
        if (res.status === 429 && tries < 2) {
            const wait = Number((await res.json().catch(() => ({})))?.retry_after ?? 5);
            await sleep(Math.min(30, wait) * 1000 + 500);
            continue;
        }
        if (!res.ok) throw new Error(`Discord said ${res.status}`);
        return res.status === 204 ? null : res.json();
    }
}

/* ---------- replies ---------- */

/** The reply you had open in the chat (the "Replying to…" bar), if any. */
export interface Reply { channelId: string; messageId: string; guildId?: string; mention: boolean; raw: Any; }

const PendingReplyStore = findByStoreName("PendingReplyStore") as Any;

export function pendingReply(channelId: string): Reply | undefined {
    const r = PendingReplyStore?.getPendingReply?.(channelId);
    const m = r?.message;
    if (!m?.id) return;
    return { channelId, messageId: m.id, guildId: r.channel?.guild_id ?? r.channel?.getGuildId?.(), mention: r.shouldMention !== false, raw: r };
}

/** Closes the "Replying to…" bar, like sending normally does. */
export function clearReply(channelId: string) {
    try { FluxDispatcher.dispatch({ type: "DELETE_PENDING_REPLY", channelId }); } catch { }
}

/** message_reference + allowed_mentions for the API. */
export const replyFields = (r?: Reply) => r ? {
    message_reference: { channel_id: r.channelId, message_id: r.messageId, ...(r.guildId ? { guild_id: r.guildId } : {}) },
    ...(r.mention ? {} : { allowed_mentions: { parse: ["users", "roles", "everyone"], replied_user: false } })
} : {};

/** Options for Discord's own sendMessage. */
function replyOptions(r?: Reply) {
    if (!r) return undefined;
    const helper = findByProps("getSendMessageOptionsForReply") as Any;
    try {
        const o = helper?.getSendMessageOptionsForReply?.(r.raw);
        if (o) return o;
    } catch { }
    return {
        messageReference: { channel_id: r.channelId, message_id: r.messageId, guild_id: r.guildId },
        ...(r.mention ? {} : { allowedMentions: { parse: ["users", "roles", "everyone"], replied_user: false } })
    };
}

async function sendViaApi(channelId: string, content: string, reply?: Reply) {
    await discordApi("POST", `/channels/${channelId}/messages`, { content, tts: false, ...replyFields(reply) });
}

/**
 * Sends `content` to the open chat. Uses Discord's own send (shows up instantly); if that's missing,
 * fails, or quietly does nothing, posts it through the API instead.
 */
export async function sendToCurrentChannel(content: string, channelId = currentChannelId(), reply?: Reply) {
    const actions = messageActions();
    if (actions) {
        const watch = waitForMessage(channelId, content, 2500);
        try {
            const sent = actions.sendMessage(channelId, { content, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] }, undefined, replyOptions(reply));
            // a send that resolves/rejects later is fine; a sync throw or rejection means fall back
            Promise.resolve(sent).catch(e => { logger.warn("[Media Manager] sendMessage rejected", e); watch.stop(); });
            if (await watch.seen) return;
        } catch (e) {
            logger.warn("[Media Manager] sendMessage failed", e);
            watch.stop();
        }
        logger.warn("[Media Manager] Discord's send didn't go through, using the API");
    }
    await sendViaApi(channelId, content, reply);
}

/* ---------- navigation / sheets ---------- */

/* ---------- full-screen screens ---------- */

/** Screens we opened as popups, newest last, so goBack() closes the right one. */
const openScreens: { close(): void; }[] = [];

// Discord's colors are theme tokens, not color strings: they only work through a themed stylesheet
const frameStyles = stylesheet.createThemedStyleSheet({
    root: { flex: 1, backgroundColor: semanticColors.BACKGROUND_PRIMARY },
    title: { flex: 1, fontSize: 18, fontWeight: "700", color: semanticColors.HEADER_PRIMARY },
    close: { fontSize: 20, color: semanticColors.INTERACTIVE_NORMAL }
});
/** solid fallback underneath, in case the theme color doesn't resolve */
const SOLID = { backgroundColor: "#1e1f22" };

function ScreenFrame({ title, render, onClose }: { title: string; render: () => any; onClose(): void; }) {
    const insets = findByProps("useSafeAreaInsets")?.useSafeAreaInsets?.() ?? { top: 0, bottom: 0 };
    const h = React.createElement;
    return h(RN.View, { style: [{ flex: 1 }, SOLID, frameStyles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }] },
        h(RN.View, { style: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 10 } },
            h(RN.Text, { style: [{ color: "#fff" }, frameStyles.title] }, title),
            h(RN.Pressable, { onPress: onClose, hitSlop: 12, style: { paddingHorizontal: 10, paddingVertical: 4 } },
                h(RN.Text, { style: [{ color: "#ccc" }, frameStyles.close] }, "✕"))),
        h(RN.View, { style: { flex: 1 } }, h(render)));
}

/**
 * Opens a full-screen screen rendered by `render`.
 * From a settings page (pass its `navigation`) it's pushed as a page; anywhere else (chat,
 * long-press menu, /manager) it opens as a full-screen popup over the chat.
 */
export function openPage(title: string, render: () => any, navigation?: Any) {
    const errors: string[] = [];
    if (navigation?.push) {
        try {
            navigation.push("BUNNY_CUSTOM_PAGE", { title, render });
            openScreens.push({ close: () => navigation.goBack?.() });
            return;
        } catch (e: any) { errors.push(`page: ${e?.message ?? e}`); }
    }

    const modals = findByProps("pushModal", "popModal") as Any;
    if (typeof modals?.pushModal === "function") {
        try {
            const key = `media-manager-${Date.now()}`;
            const close = () => {
                const i = openScreens.findIndex(s => s === entry);
                if (i !== -1) openScreens.splice(i, 1);
                modals.popModal(key);
            };
            const entry = { close };
            const Screen = () => React.createElement(ScreenFrame, { title, render, onClose: close });
            modals.pushModal({ key, modal: { key, modal: Screen, animation: "slide-up", shouldPersistUnderModals: false, closable: true } });
            openScreens.push(entry);
            return;
        } catch (e: any) { errors.push(`popup: ${e?.message ?? e}`); }
    }

    // last resort: a tall bottom sheet
    const sheets = findByProps("openLazy", "hideActionSheet") as Any;
    if (typeof sheets?.openLazy === "function") {
        try {
            const key = "MediaManagerScreen";
            const Sheet = () => React.createElement(RN.View, { style: [{ height: RN.Dimensions.get("window").height * 0.88 }, SOLID, frameStyles.root] },
                React.createElement(ScreenFrame, { title, render, onClose: () => sheets.hideActionSheet(key) }));
            sheets.openLazy(Promise.resolve({ default: Sheet }), key, {});
            openScreens.push({ close: () => sheets.hideActionSheet(key) });
            return;
        } catch (e: any) { errors.push(`sheet: ${e?.message ?? e}`); }
    }

    logger.error("[Media Manager] couldn't open screen", errors);
    showToast(`Couldn't open ${title}${errors.length ? ` (${errors[0]})` : ""}`);
}

/** Closes the screen opened last. */
export function goBack() {
    const top = openScreens.pop();
    if (top) {
        try { top.close(); } catch { }
        return;
    }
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
    if (typeof picker?.getDocumentAsync !== "function") return pickFromFolder();
    const res = await picker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true, multiple: false });
    if (!res || res.canceled || res.type === "cancel") return null;
    const uri: string | undefined = res.assets?.[0]?.uri ?? res.uri;
    if (!uri) return null;
    const fs = findByProps("readAsStringAsync") as Any;
    if (typeof fs?.readAsStringAsync === "function") return fs.readAsStringAsync(uri);
    return (await fetch(uri)).text();
}

/**
 * No file picker: ask for a folder through Android's storage access instead, then read the
 * newest Media Manager export in it.
 */
async function pickFromFolder(): Promise<string | null> {
    const saf = (findByProps("StorageAccessFramework") as Any)?.StorageAccessFramework;
    const fs = findByProps("readAsStringAsync") as Any;
    if (typeof saf?.requestDirectoryPermissionsAsync !== "function" || typeof fs?.readAsStringAsync !== "function")
        throw new Error("This Discord version can't open files. Use Import from clipboard (the export is small now)");
    const perm = await saf.requestDirectoryPermissionsAsync();
    if (!perm?.granted) return null;
    const files: string[] = await saf.readDirectoryAsync(perm.directoryUri);
    const exports = files.filter(f => /media-manager-export[^/]*\.(json|txt)$/i.test(decodeURIComponent(f)));
    if (!exports.length) throw new Error("No media-manager-export file in that folder");
    // newest first by name ("(1)", "(2)" copies sort after the original)
    exports.sort((a, b) => decodeURIComponent(b).localeCompare(decodeURIComponent(a)));
    return fs.readAsStringAsync(exports[0]);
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

/* ---------- sending a video as a file ---------- */

const ATTACHMENT = /^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\/attachments\//;

/** Discord attachment videos: sent as a link, Discord shows the file name above the player. */
export const sendsAsFile = (url: string) => ATTACHMENT.test(url) && isVideoUrl(url);

function uploadLimit() {
    // Nitro: 500 MB, Nitro Basic / Classic: 50 MB, everyone else: 10 MB
    const t = currentUser()?.premiumType ?? 0;
    return (t === 2 ? 500 : t === 1 || t === 3 ? 50 : 10) * 1024 * 1024;
}

/** A working link for an attachment (stored ones expire after about a day). */
export async function freshUrl(url: string) {
    try {
        const r = await discordApi("POST", "/attachments/refresh-urls", { attachment_urls: [url] });
        return r?.refreshed_urls?.[0]?.refreshed ?? url;
    } catch {
        return url;
    }
}

/**
 * Re-uploads an attachment video as a file, so it shows as a plain video with no link above it.
 * Resolves false (nothing sent) when it can't, so the caller can send the link instead.
 */
export async function sendVideoFile(channelId: string, url: string, onStart?: () => void, reply?: Reply): Promise<boolean> {
    const src = await freshUrl(url);
    const head = await fetch(src, { method: "HEAD" }).catch(() => null);
    const size = Number(head?.headers.get("content-length") ?? 0);
    if (!head?.ok || size > uploadLimit()) {
        if (size > uploadLimit()) showToast(`Too big to upload (${Math.round(size / 1048576)} MB), sending the link`);
        return false;
    }
    onStart?.();
    const res = await fetch(src);
    if (!res.ok) return false;
    const blob = await res.blob();
    const name = src.split(/[?#]/)[0].split("/").pop() || "video.mp4";
    let filename = name;
    try { filename = decodeURIComponent(name); } catch { }
    filename = filename.replace(/[^\w.-]+/g, "_");
    const slot = await discordApi("POST", `/channels/${channelId}/attachments`, { files: [{ filename, file_size: blob.size, id: "0" }] });
    const att = slot?.attachments?.[0];
    if (!att?.upload_url) throw new Error("Discord didn't give an upload slot");
    const put = await fetch(att.upload_url, { method: "PUT", body: blob, headers: { "Content-Type": blob.type || "video/mp4" } });
    if (!put.ok) throw new Error(`Upload failed (${put.status})`);
    await discordApi("POST", `/channels/${channelId}/messages`, {
        content: "",
        attachments: [{ id: "0", filename, uploaded_filename: att.upload_filename }],
        ...replyFields(reply)
    });
    return true;
}

/* ---------- previewing ---------- */

/** Opens a favorite in Discord's own media viewer (plays videos); the browser if that's not found. */
export async function previewMedia(fav: { url: string; src: string; width: number; height: number; video: boolean; }) {
    const uri = ATTACHMENT.test(fav.src) ? await freshUrl(fav.src) : fav.src;
    const viewer = findByProps("openMediaModal") as Any;
    const { width, height } = RN.Dimensions.get("window");
    try {
        if (!viewer?.openMediaModal) throw new Error("no media viewer");
        viewer.openMediaModal({
            initialSources: [{
                uri,
                sourceURI: uri,
                ...(fav.video ? { videoURI: uri, type: "video", isVideo: true } : { type: "image" }),
                width: fav.width || width,
                height: fav.height || width
            }],
            initialIndex: 0,
            originLayout: { width: 0, height: 0, x: width / 2, y: height / 2, resizeMode: "fill" }
        });
    } catch (e) {
        logger.warn("[Media Manager] media viewer failed, opening in the browser", e);
        RN.Linking.openURL(uri);
    }
}
