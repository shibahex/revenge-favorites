// "Sent here": which favorites are already in this DM (sent by you or the other people there),
// like on the PC. Only DMs and group DMs, not servers. Found from new messages as they arrive,
// what Discord has loaded for the chat, and a search of the chat's history when the manager
// opens (only what's new since the last search).

import { logger } from "@vendetta";
import { findByStoreName } from "@vendetta/metro";
import { FluxDispatcher } from "@vendetta/metro/common";

import { account, allFavorites, onFavorited } from "./data";
import { favLink, forwardedOf } from "./media";
import { currentUserId, discordApi as api, MessageStore } from "./discord";

type Any = Record<string, any>;

const ChannelStore = findByStoreName("ChannelStore") as Any;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const CDN = /^https?:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\//;
/** a Discord file's path without host or signature, so differently signed links match */
const cdnPath = (u: string) => u.replace(CDN, "").split(/[?#]/)[0];
/** snowflake compare without BigInt */
const newer = (a: string, b: string) => (a.length - b.length) || (a > b ? 1 : a < b ? -1 : 0);
const MAX_PER_CHAT = 3000;

export const isDm = (id: string) => { const c = ChannelStore?.getChannel?.(id); return !!c && !c.guild_id; };

// Kept in memory and saved at most every 10s: plugin storage rewrites everything on each change,
// and a history search finds media page by page.
let mem: { id: string; sent: Record<string, string[]>; searched: Record<string, string>; } | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function state() {
    // storage hands out new wrapper objects each time, so compare by account id
    const id = currentUserId();
    if (mem?.id !== id) {
        const a = account() as Any;
        mem = { id, sent: JSON.parse(JSON.stringify(a.sentHere ?? {})), searched: { ...(a.sentSearched ?? {}) } };
    }
    return mem;
}
function saveSoon() {
    const m = state();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        if (currentUserId() !== m.id) return;
        const a = account() as Any;
        a.sentHere = m.sent;
        a.sentSearched = m.searched;
    }, 10_000);
}
const sentMap = () => state().sent;
const searched = () => state().searched;

let index: { favs: unknown; byUrl: Map<string, string>; } | null = null;
let version = 0;
const listeners = new Set<() => void>();
export const onSentChange = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
export const sentVersion = () => version;

/** favorite links by every form a message could carry them in */
function favIndex() {
    const favs = allFavorites();
    if (index?.favs === favs) return index.byUrl;
    const byUrl = new Map<string, string>();
    for (const f of favs) {
        byUrl.set(f.url, f.url);
        for (const u of [f.url, f.src]) if (CDN.test(u)) byUrl.set(cdnPath(u), f.url);
    }
    index = { favs, byUrl };
    return byUrl;
}

function urlsOf(m: Any): string[] {
    const out: string[] = [...(String(m?.content ?? "").match(/https?:\/\/\S+/g) ?? [])];
    for (const e of m?.embeds ?? []) out.push(e?.url, e?.image?.url, e?.thumbnail?.url, e?.video?.url);
    for (const a of m?.attachments ?? []) out.push(a?.url, a?.proxy_url ?? a?.proxyURL);
    for (const f of forwardedOf(m)) out.push(...urlsOf(f));
    return out.filter((u): u is string => typeof u === "string");
}

/** Marks favorites found in these messages of a DM. */
export function scanMessages(channelId: string, messages: Any[]) {
    if (!messages.length) return;
    const byUrl = favIndex();
    const map = sentMap();
    const have = new Set(map[channelId] ?? []);
    const before = have.size;
    for (const m of messages) {
        for (const u of urlsOf(m)) {
            const fav = byUrl.get(u) ?? (CDN.test(u) ? byUrl.get(cdnPath(u)) : undefined);
            if (fav) have.add(fav);
        }
    }
    if (have.size === before) return;
    map[channelId] = [...have].slice(-MAX_PER_CHAT);
    saveSoon();
    version++;
    listeners.forEach(fn => fn());
}

let cache: { v: number; ch: string; set: Set<string>; } | null = null;
export function sentIn(url: string, channelId: string) {
    if (cache?.v !== version || cache.ch !== channelId) {
        // plus what the people in this DM posted anywhere ("user:<id>", from favoriting it)
        const map = sentMap();
        const people: string[] = ChannelStore?.getChannel?.(channelId)?.recipients ?? [];
        cache = { v: version, ch: channelId, set: new Set([...(map[channelId] ?? []), ...people.flatMap(id => map[`user:${id}`] ?? [])]) };
    }
    return cache.set.has(url);
}

const onCreate = ({ message: m, optimistic }: Any) => {
    if (optimistic || !m?.channel_id || !isDm(m.channel_id)) return;
    scanMessages(m.channel_id, [m]);
};
const onUpdate = ({ message: m }: Any) => {
    // embeds for a link usually arrive in an update
    if (m?.channel_id && m.embeds?.length && isDm(m.channel_id)) scanMessages(m.channel_id, [m]);
};

/** Marks these links as already in the DM (e.g. you favorited what the other person posted). */
export function markInChat(channelId: string, urls: string[]) {
    if (!channelId || (!channelId.startsWith("user:") && !isDm(channelId))) return;
    const map = sentMap();
    const have = new Set(map[channelId] ?? []);
    const before = have.size;
    urls.forEach(u => have.add(u));
    if (have.size === before) return;
    map[channelId] = [...have].slice(-MAX_PER_CHAT);
    saveSoon();
    version++;
    listeners.forEach(fn => fn());
}

export function startSent() {
    // favoriting from a DM: it's already in that DM
    // and someone else's post counts in your DMs with them, wherever you saved it from
    onFavorited(m => {
        const urls = [...new Set([m.url, favLink(m.url)])];
        if (m.channelId) markInChat(m.channelId, urls);
        if (m.authorId && m.authorId !== currentUserId()) markInChat(`user:${m.authorId}`, urls);
    });
    FluxDispatcher.subscribe("MESSAGE_CREATE", onCreate);
    FluxDispatcher.subscribe("MESSAGE_UPDATE", onUpdate);
}
export function stopSent() {
    onFavorited(() => { });
    FluxDispatcher.unsubscribe("MESSAGE_CREATE", onCreate);
    FluxDispatcher.unsubscribe("MESSAGE_UPDATE", onUpdate);
}

const PAGE = 25;
const MAX_OFFSET = 4975;
const running = new Set<string>();

/** Runs when the manager opens in a DM: what's loaded now, then the history in the background. */
export function findSentHere(channelId: string) {
    if (!channelId || !isDm(channelId)) return;
    try {
        const msgs = MessageStore?.getMessages?.(channelId);
        scanMessages(channelId, msgs?.toArray?.() ?? msgs?._array ?? []);
    } catch { }
    searchHistory(channelId).catch(e => logger.warn("[Media Manager] sent-here search stopped", e));
}

async function searchPage(channelId: string, has: string, offset: number, since?: string) {
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            const body = await api("GET", `/channels/${channelId}/messages/search`, undefined, { has, offset: String(offset), ...(since ? { min_id: since } : {}) });
            // 202: Discord is still indexing this chat; it says how long to wait
            if (body && !body.messages && body.retry_after != null) {
                await sleep(Math.min(15, Number(body.retry_after) || 3) * 1000);
                continue;
            }
            return body as { messages?: Any[][]; total_results?: number; };
        } catch (e) {
            if (attempt === 3) throw e;
            await sleep(3000);
        }
    }
    return null;
}

async function searchHistory(channelId: string) {
    if (running.has(channelId)) return;
    running.add(channelId);
    try {
        const since = searched()[channelId];
        let newest = since ?? "0";
        for (const has of ["file", "link", "embed"]) {
            for (let offset = 0; offset <= MAX_OFFSET; offset += PAGE) {
                const body = await searchPage(channelId, has, offset, since);
                const found = (body?.messages ?? []).flat();
                if (!found.length) break;
                scanMessages(channelId, found);
                for (const m of found) if (newer(m.id, newest) > 0) newest = m.id;
                if (found.length < PAGE) break;
                await sleep(1100); // search is rate limited; stay under it
            }
        }
        searched()[channelId] = newest;
        saveSoon();
    } finally {
        running.delete(channelId);
    }
}
