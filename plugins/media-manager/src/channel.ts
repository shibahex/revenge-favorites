// Your favorites channel (set on the PC, or with /favchannel here): favorites kept as messages in a
// channel of your own, since Discord's favorites have a size cap. Same idea as the desktop plugin.
// It also carries the sync file that keeps tags/folders in sync with the PC (see phoneSync.ts).

import { logger } from "@vendetta";
import { FluxDispatcher } from "@vendetta/metro/common";
import { storage } from "@vendetta/plugin";

import { currentUserId, discordApi } from "./discord";

type Any = Record<string, any>;

export interface ChannelFav {
    url: string;
    src: string;
    width: number;
    height: number;
    video: boolean;
    messageId: string;
    tags: string[];
    content: string;
    added: number;
    /** the Reddit Favorites app's webhook that posted it: edits go through that webhook */
    hook?: string;
}
export interface SyncMessage { id: string; url: string; }

const CDN = /^https?:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\//;
const VIDEO = /\.(mp4|webm|mov|m4v)$/i;
const SYNC_NAME = /^media-manager-sync.*\.txt$/i;
const favLink = (u: string) => CDN.test(u) ? u.split(/[?#]/)[0] : u;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/* ---------- which channel ---------- */

const acct = (): Any => {
    storage.accounts ??= {};
    return storage.accounts[currentUserId() || "unknown"] ??= { rules: "", tags: {}, private: [] };
};
export const favoritesChannel = (): string => acct().channel ?? "";
export function setFavoritesChannel(id: string) {
    acct().channel = id;
    list = [];
    syncs = [];
    loadedAt = 0;
    emit();
    reloadChannel();
}

/* ---------- requests ---------- */

/** Through Discord's own request client (see discordApi), never plain fetch with the token. */
const api = (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, query?: Record<string, string>) =>
    discordApi(method, path, body, query);

/* ---------- state ---------- */

let list: ChannelFav[] = [];
let urls = new Set<string>();
/** newest first */
let syncs: SyncMessage[] = [];
let loadedAt = 0;
let loading = false;
const listeners = new Set<() => void>();
const syncListeners = new Set<(newest: SyncMessage | null) => void>();

export const getChannelFavs = () => list;
export const isChannelFav = (url: string) => urls.has(url);
export const channelFavOf = (url: string) => list.find(f => f.url === url);
export const newestSync = () => syncs[0] ?? null;
export const onChannelChange = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
export const onSyncMessage = (fn: (m: SyncMessage | null) => void) => (syncListeners.add(fn), () => void syncListeners.delete(fn));

function emit() {
    urls = new Set(list.map(f => f.url));
    listeners.forEach(fn => fn());
}
function setList(next: ChannelFav[]) {
    list = next.sort((a, b) => b.added - a.added);
    emit();
}
function setSyncs(next: SyncMessage[]) {
    syncs = next.sort((a, b) => newer(b.id, a.id));
    syncListeners.forEach(fn => fn(newestSync()));
}

/* ---------- reading messages ---------- */

export const tagsInText = (content: string) =>
    ((content ?? "").match(/^tags:\s*(.*)$/im)?.[1] ?? "").split(",").map(t => t.trim()).filter(Boolean);
export const withTagsLine = (content: string, tags: string[]) =>
    [...(content ?? "").split("\n").filter(l => l.trim() && !/^tags:/i.test(l.trim())), ...(tags.length ? [`tags: ${tags.join(", ")}`] : [])].join("\n");

const addedAt = (id: string) => Math.floor(Number(id) / 4194304) + 1420070400000;
/** snowflake compare without BigInt: longer is newer, else compare as text */
const newer = (a: string, b: string) => (a.length - b.length) || (a > b ? 1 : a < b ? -1 : 0);
const mine = (m: Any) => m?.id && m.author?.id === currentUserId();
/** Posts from the Reddit Favorites Android app, which saves through a webhook with this name. */
const fromApp = (m: Any) => !!m?.id && !!(m.webhook_id ?? m.webhookId) && m.author?.username === "Reddit Favorites";
/** message id -> tags changed here that aren't in the webhook's message yet */
const hookTags = (): Record<string, string[]> => acct().hookTags ??= {};

/* ---------- the app's webhook (a message can only be edited by whoever posted it) ---------- */

/** webhook id -> its token, kept in memory only */
const hookTokens = new Map<string, Promise<string>>();
function hookToken(id: string): Promise<string> {
    let t = hookTokens.get(id);
    if (!t) {
        t = api("GET", `/webhooks/${id}`).then(w => {
            if (!w?.token) throw new Error("no access to the webhook");
            return w.token as string;
        });
        hookTokens.set(id, t);
        t.catch(() => hookTokens.delete(id));
    }
    return t;
}

/** Edits one of the webhook's messages. Its token is the only login used here, never your account's. */
export async function editHookMessage(hook: string, messageId: string, content: string) {
    const token = await hookToken(hook);
    const res = await fetch(`https://discord.com/api/v10/webhooks/${hook}/${token}/messages/${messageId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } })
    });
    if (!res.ok) throw new Error(`Discord said ${res.status}`);
}

/** The app keeps one message for the tag list, which it can read back (a webhook can't read a channel). */
export const TAG_LIST = "Media Manager tag list";
export interface TagListMessage { id: string; hook: string; content: string; }
let tagList: TagListMessage | null = null;
export const tagListMessage = () => tagList;
const tagListListeners = new Set<() => void>();
export const onTagListMessage = (fn: () => void) => (tagListListeners.add(fn), () => void tagListListeners.delete(fn));

/** True if the message is a tag list (the newest one is used). */
function noteTagList(m: Any): boolean {
    if (!fromApp(m) || !String(m.content ?? "").startsWith(TAG_LIST)) return false;
    if (!tagList || newer(m.id, tagList.id) >= 0) {
        const isNew = tagList?.id !== m.id;
        tagList = { id: m.id, hook: m.webhook_id ?? m.webhookId, content: m.content };
        if (isNew) tagListListeners.forEach(fn => fn());
    }
    return true;
}

function syncIn(m: Any): SyncMessage | null {
    if (!mine(m)) return null;
    const a = (m.attachments ?? []).find((x: Any) => SYNC_NAME.test(x.filename ?? ""));
    return a ? { id: m.id, url: a.url } : null;
}

function favsIn(m: Any): ChannelFav[] {
    // DM copies from /syncdms (desktop) aren't favorites
    const hook = fromApp(m);
    if ((!mine(m) && !hook) || syncIn(m) || String(m.content ?? "").startsWith("-# DM ·")) return [];
    const base = { messageId: m.id, tags: (hook && hookTags()[m.id]) || tagsInText(m.content ?? ""), content: m.content ?? "", added: addedAt(m.id), hook: hook ? (m.webhook_id ?? m.webhookId) as string : undefined };
    const out: ChannelFav[] = [];
    for (const a of m.attachments ?? []) {
        const type: string = a.content_type ?? a.contentType ?? "";
        const video = type.startsWith("video/") || VIDEO.test(a.filename ?? "");
        if (!video && !type.startsWith("image/") && !/\.(png|jpe?g|gif|webp|avif)$/i.test(a.filename ?? "")) continue;
        out.push({ ...base, url: favLink(a.url), src: a.proxy_url ?? a.proxyURL ?? a.url, width: a.width ?? 0, height: a.height ?? 0, video });
    }
    for (const e of m.embeds ?? []) {
        const v = e.video, img = e.image ?? e.thumbnail;
        if ((e.type === "gifv" || e.type === "video") && v?.url && e.url)
            out.push({ ...base, url: favLink(e.url), src: v.proxy_url ?? v.proxyURL ?? v.url, width: v.width ?? 0, height: v.height ?? 0, video: true });
        else if (e.type === "image" && img?.url)
            out.push({ ...base, url: favLink(e.url ?? img.url), src: img.proxy_url ?? img.proxyURL ?? img.url, width: img.width ?? 0, height: img.height ?? 0, video: false });
    }
    return out;
}

const MAX_PAGES = 20;

let loadPromise: Promise<void> | null = null;

/** Reads the whole channel (fresh links; they expire after about a day). One read at a time. */
export function reloadChannel(): Promise<void> {
    if (!favoritesChannel()) return Promise.resolve();
    return loadPromise ??= readChannel().finally(() => { loadPromise = null; });
}

/** Resolves once the channel has been read at least once (reads it if needed). */
export async function channelReady() {
    if (loadPromise) await loadPromise;
    if (!loadedAt) await reloadChannel();
    return loadedAt > 0;
}

async function readChannel() {
    const ch = favoritesChannel();
    loading = true;
    try {
        const all: ChannelFav[] = [];
        const found: SyncMessage[] = [];
        tagList = null;
        let before = "";
        for (let page = 0; page < MAX_PAGES; page++) {
            const msgs = await api("GET", `/channels/${ch}/messages`, undefined, { limit: "100", ...(before ? { before } : {}) });
            // a failed read must never look like an empty channel (the sync would take it as "no file")
            if (!Array.isArray(msgs)) throw new Error("Discord didn't return the channel's messages");
            for (const m of msgs) {
                if (noteTagList(m)) continue;
                all.push(...favsIn(m));
                const s = syncIn(m);
                if (s) found.push(s);
            }
            if (msgs.length < 100) break;
            before = msgs[msgs.length - 1].id;
            await sleep(1500);
        }
        if (favoritesChannel() !== ch) return;
        loadedAt = Date.now();
        setList(all);
        setSyncs(found);
        // tag changes that couldn't be written last time
        const waiting = hookTags();
        for (const id of Object.keys(waiting)) {
            const f = all.find(x => x.messageId === id);
            if (!f) delete waiting[id];
            else saveTagsSoon(id);
        }
    } catch (e) {
        logger.error("[Media Manager] couldn't read the favorites channel", e);
    } finally {
        loading = false;
    }
}

export function refreshIfStale() {
    if (favoritesChannel() && Date.now() - loadedAt > 30 * 60_000) reloadChannel();
}

/** Messages coming and going in the channel, from any device. */
const onCreate = ({ message: m }: Any) => {
    if (m?.channel_id !== favoritesChannel()) return;
    if (noteTagList(m)) return;
    const s = syncIn(m);
    if (s) return void setSyncs([s, ...syncs.filter(x => x.id !== s.id)]);
    const found = favsIn(m);
    if (found.length) setList([...found, ...list.filter(f => f.messageId !== m.id)]);
};
const onUpdate = ({ message: m }: Any) => {
    if (m?.channel_id !== favoritesChannel() || !list.some(f => f.messageId === m.id)) {
        if (m?.channel_id === favoritesChannel()) onCreate({ message: m }); // embed arrived for a link post
        return;
    }
    if (!m.author || (!m.attachments && !m.embeds)) {
        if (typeof m.content !== "string") return;
        const tags = hookTags()[m.id] ?? tagsInText(m.content);
        return void setList(list.map(f => f.messageId === m.id ? { ...f, tags, content: m.content } : f));
    }
    const found = favsIn(m);
    if (found.length) setList([...found, ...list.filter(f => f.messageId !== m.id)]);
};
const onDelete = ({ id, channelId }: Any) => {
    if (channelId !== favoritesChannel()) return;
    if (syncs.some(s => s.id === id)) return void setSyncs(syncs.filter(s => s.id !== id));
    if (list.some(f => f.messageId === id)) setList(list.filter(f => f.messageId !== id));
};

export function startChannel() {
    FluxDispatcher.subscribe("MESSAGE_CREATE", onCreate);
    FluxDispatcher.subscribe("MESSAGE_UPDATE", onUpdate);
    FluxDispatcher.subscribe("MESSAGE_DELETE", onDelete);
    setTimeout(reloadChannel, 6000);
}

export function stopChannel() {
    FluxDispatcher.unsubscribe("MESSAGE_CREATE", onCreate);
    FluxDispatcher.unsubscribe("MESSAGE_UPDATE", onUpdate);
    FluxDispatcher.unsubscribe("MESSAGE_DELETE", onDelete);
}

/* ---------- changing things ---------- */

/** Saves a favorite to the channel as a link post (its tags in the text). */
export async function saveLink(url: string, tags: string[]) {
    const ch = favoritesChannel();
    if (!ch) throw new Error("No favorites channel. Type /favchannel in the channel you want.");
    const m = await api("POST", `/channels/${ch}/messages`, { content: withTagsLine(url, tags) });
    onCreate({ message: m });
}

export async function removeFromChannel(favUrls: string[]) {
    const ch = favoritesChannel();
    const ids = new Set(list.filter(f => favUrls.includes(f.url)).map(f => f.messageId));
    for (const id of ids) {
        try { await api("DELETE", `/channels/${ch}/messages/${id}`); } catch (e) { logger.warn("[Media Manager] delete failed", e); }
    }
    setList(list.filter(f => !ids.has(f.messageId)));
}

let tagTimer: ReturnType<typeof setTimeout> | undefined;
const dirty = new Set<string>();

/** Sets a channel favorite's tags; written into its message a few seconds later (batched). */
export function setChannelTags(url: string, tags: string[]) {
    const f = channelFavOf(url);
    if (!f) return;
    setList(list.map(x => x.messageId === f.messageId ? { ...x, tags } : x));
    if (f.hook) hookTags()[f.messageId] = tags;
    saveTagsSoon(f.messageId);
}

function saveTagsSoon(messageId: string) {
    dirty.add(messageId);
    clearTimeout(tagTimer);
    tagTimer = setTimeout(async () => {
        const ch = favoritesChannel();
        for (const id of [...dirty]) {
            dirty.delete(id);
            const f = list.find(x => x.messageId === id);
            if (!f) continue;
            const content = withTagsLine(f.content, f.tags);
            if (content === f.content) {
                delete hookTags()[id];
                continue;
            }
            try {
                if (f.hook) {
                    await editHookMessage(f.hook, id, content);
                    // unless they were changed again meanwhile
                    if (!dirty.has(id)) delete hookTags()[id];
                } else await api("PATCH", `/channels/${ch}/messages/${id}`, { content });
                setList(list.map(x => x.messageId === id ? { ...x, content } : x));
            } catch (e) {
                logger.warn("[Media Manager] couldn't update tags", e);
            }
            await sleep(1200);
        }
    }, 4000);
}

/* ---------- sync file ---------- */

export async function readSyncFile(m: SyncMessage): Promise<string> {
    const res = await fetch(m.url);
    if (!res.ok) throw new Error(`couldn't download the sync file (${res.status})`);
    return res.text();
}

/** Sync files this device posted, so it doesn't sync again in reaction to its own post. */
const ownSyncs = new Set<string>();
export const isOwnSync = (id: string) => ownSyncs.has(id);

/** Posts a new sync file and deletes the older ones. Returns the new message id. */
export async function postSyncFile(text: string, filename: string, content: string) {
    const ch = favoritesChannel();
    const slot = await api("POST", `/channels/${ch}/attachments`, { files: [{ filename, file_size: text.length, id: "0" }] });
    const att = slot?.attachments?.[0];
    if (!att?.upload_url) throw new Error("Discord didn't give an upload slot");
    const put = await fetch(att.upload_url, { method: "PUT", body: text, headers: { "Content-Type": "text/plain" } });
    if (!put.ok) throw new Error(`upload failed (${put.status})`);
    const m = await api("POST", `/channels/${ch}/messages`, { content, attachments: [{ id: "0", filename, uploaded_filename: att.upload_filename }] });
    if (m?.id) ownSyncs.add(m.id);
    // keep the newest older file as a backup; only ones older than that go
    const old = syncs.map(s => s.id).slice(1);
    onCreate({ message: m });
    for (const id of old) {
        await sleep(3000);
        try { await api("DELETE", `/channels/${ch}/messages/${id}`); } catch { }
    }
    setSyncs(syncs.filter(s => !old.includes(s.id)));
    return m?.id as string;
}
