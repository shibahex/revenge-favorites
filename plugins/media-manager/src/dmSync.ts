// /syncdms on the phone: copies a DM (or group DM) into a channel of yours, oldest first, then
// keeps copying new messages. Same format as the desktop plugin, and either device picks up
// where the other left off: every copy links to its original, so the newest copy in the
// channel says how far that DM has been copied (no duplicates when both have it on).

import { logger } from "@vendetta";
import { findByStoreName } from "@vendetta/metro";
import { FluxDispatcher } from "@vendetta/metro/common";

import { account } from "./data";
import { currentUserId, discordApi as api } from "./discord";

type Any = Record<string, any>;
interface Mirror { target: string; last: string; copied: number; gen: string; }

const ChannelStore = findByStoreName("ChannelStore") as Any;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const EPOCH = 1420070400000;

export const MIRROR_MARK = "-# DM ·";
/** snowflake compare without BigInt: longer is newer, else compare as text */
const newer = (a: string, b: string) => (a.length - b.length) || (a > b ? 1 : a < b ? -1 : 0);
const timeOf = (id: string) => Math.floor(Number(id) / 4194304) + EPOCH;
// a snowflake for "now"; the low bits lose precision but it's only a starting point
const nowId = () => ((Date.now() - EPOCH) * 4194304).toFixed(0);

const mirrors = (): Record<string, Mirror> => ((account() as Any).dmMirrors ??= {});
export const mirrorOf = (dm: string): Mirror | null => mirrors()[dm] ?? null;
export const isDm = (id: string) => { const c = ChannelStore?.getChannel?.(id); return !!c && !c.guild_id; };

export function parseChannel(text: string) {
    const t = text.trim();
    return t.match(/^<#(\d{17,20})>$/)?.[1]
        ?? t.match(/channels\/(?:@me|\d+)\/(\d{17,20})/)?.[1]
        ?? t.match(/^(\d{17,20})$/)?.[1]
        ?? null;
}

export function setMirror(dm: string, target: string, fromNow: boolean) {
    mirrors()[dm] = { target, last: fromNow ? nowId() : "0", copied: 0, gen: Math.random().toString(36).slice(2) };
}
export function removeMirror(dm: string) {
    delete mirrors()[dm];
}

const running = new Set<string>();
const again = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
export const isCopying = (dm: string) => running.has(dm);

function schedule(dm: string, ms: number) {
    clearTimeout(timers.get(dm));
    timers.set(dm, setTimeout(() => {
        timers.delete(dm);
        catchUp(dm).catch(e => logger.error("[Media Manager] DM copy failed", e));
    }, ms));
}

// Waits so a burst of chat goes out as one post. The PC waits 60s; waiting longer here means the
// PC usually goes first and this side then sees the copy and skips it.
const onCreate = ({ message: m, optimistic }: Any) => {
    if (optimistic || !m?.channel_id || m.state === "SENDING" || !mirrorOf(m.channel_id)) return;
    schedule(m.channel_id, 75_000);
};

export function startDmSync() {
    FluxDispatcher.subscribe("MESSAGE_CREATE", onCreate);
    for (const dm of Object.keys(mirrors())) schedule(dm, 20_000);
}
export function stopDmSync() {
    FluxDispatcher.unsubscribe("MESSAGE_CREATE", onCreate);
    timers.forEach(clearTimeout);
    timers.clear();
}

/* ---------- staying under Discord's spam detection ----------
 * Reposting a whole DM from your own account at a message a second got the account locked for
 * spam. Same rules as the PC: several messages and up to 10 files per post, posts at least GAP
 * apart (measured from the newest copy in the channel, so both devices together keep that pace),
 * at most DAILY posts a day, and any error from Discord pauses copying for PAUSE.
 */
const GAP = 15_000;
const JITTER = 5_000;
const DAILY = 150;
const PAUSE = 6 * 3600_000;
const DAY = 24 * 3600_000;
const MAX_FILES = 10;
const MAX_TEXT = 2000;

interface Meta { pausedUntil: number; posts: string[]; }
const meta = (): Meta => ((account() as Any).dmMeta ??= { pausedUntil: 0, posts: [] });
function notePosts(ids: string[]) {
    const cutoff = Date.now() - DAY;
    const m = meta();
    m.posts = [...new Set([...(m.posts ?? []), ...ids])].filter(id => timeOf(id) > cutoff);
}

/** How far this DM has been copied (any device), when the last copy was posted, your copies today. */
async function targetState(target: string, dm: string, pages: number) {
    const link = new RegExp(`/channels/@me/${dm}/(\\d+)`, "g");
    const me = currentUserId();
    const cutoff = Date.now() - DAY;
    let done: string | null = null, lastPost = 0;
    const mine: string[] = [];
    let before = "";
    for (let page = 0; page < pages; page++) {
        const msgs: Any[] = await api("GET", `/channels/${target}/messages`, undefined, { limit: "100", ...(before ? { before } : {}) }) ?? [];
        for (const m of msgs) {
            const text = String(m.content ?? "");
            if (!text.startsWith(MIRROR_MARK)) continue;
            lastPost = Math.max(lastPost, timeOf(m.id));
            if (m.author?.id === me && timeOf(m.id) > cutoff) mine.push(m.id);
            for (const hit of text.matchAll(link)) if (!done || newer(hit[1], done) > 0) done = hit[1];
        }
        if (msgs.length < 100) break;
        before = msgs[msgs.length - 1].id;
        await sleep(1500);
    }
    return { done, lastPost, mine };
}

interface Part { id: string; text: string; files: Any[]; }
const nameOf = (u: Any) => u?.global_name || u?.username || "unknown";

function partOf(m: Any, dm: string): Part {
    const snap = m.message_snapshots?.[0]?.message;
    const files = [...(m.attachments ?? []), ...(snap?.attachments ?? [])].slice(0, MAX_FILES);
    const when = Math.floor(timeOf(m.id) / 1000);
    const header = `${MIRROR_MARK} **${nameOf(m.author)}** · <t:${when}:f>${m.edited_timestamp ? " · edited" : ""}${snap ? " · forwarded" : ""}${files.length ? ` · 📎${files.length}` : ""} · [jump](<https://discord.com/channels/@me/${dm}/${m.id}>)`;
    const lines: string[] = [header];
    if (m.content) lines.push(m.content);
    if (snap?.content) lines.push(String(snap.content).split("\n").map((l: string) => `> ${l}`).join("\n"));
    for (const s of m.sticker_items ?? []) lines.push(`[sticker: ${s.name}]`);
    for (const e of m.embeds ?? []) if (e.url && !String(m.content ?? "").includes(e.url)) lines.push(e.url);
    return { id: m.id, text: lines.join("\n"), files };
}

export async function catchUp(dm: string, progress?: (n: number) => void): Promise<number> {
    if (running.has(dm)) { again.add(dm); return 0; }
    const pausedUntil = meta().pausedUntil ?? 0;
    if (Date.now() < pausedUntil) {
        schedule(dm, pausedUntil - Date.now() + 60_000);
        throw new Error(`paused after Discord refused a post; resumes in ${Math.ceil((pausedUntil - Date.now()) / 60_000)} min`);
    }
    running.add(dm);
    const me = currentUserId();
    let n = 0;
    try {
        const start = mirrorOf(dm);
        if (!start) return 0;
        // storage hands out new wrapper objects, so "same mirror" is checked by its gen id
        const same = () => currentUserId() === me && mirrorOf(dm)?.gen === start.gen;
        let seen = start.last;
        let bundle: Part[] = [];

        const flush = async (): Promise<boolean> => {
            if (!bundle.length) { start.last = seen; return true; }
            notePosts([]);
            const posts = meta().posts;
            if (posts.length >= DAILY) {
                const free = Math.min(...posts.map(timeOf)) + DAY - Date.now();
                schedule(dm, Math.max(free, 0) + 60_000);
                return false;
            }
            const st = await targetState(start.target, dm, 1);
            notePosts(st.mine);
            if (st.done) bundle = bundle.filter(p => newer(p.id, st.done!) > 0);
            if (bundle.length) {
                const wait = st.lastPost + GAP + Math.random() * JITTER - Date.now();
                if (wait > 0) await sleep(wait);
                if (!same()) return false;
                try {
                    await post(start.target, bundle);
                } catch (e: any) {
                    meta().pausedUntil = Date.now() + PAUSE;
                    schedule(dm, PAUSE + 60_000);
                    throw new Error(`Discord refused a post (${e?.message ?? e}); copying paused for 6 hours`);
                }
                n += bundle.length;
                start.copied += bundle.length;
                progress?.(n);
            }
            start.last = seen;
            bundle = [];
            return true;
        };

        const st = await targetState(start.target, dm, 2).catch(() => null);
        if (st) {
            notePosts(st.mine);
            if (st.done && newer(st.done, start.last) > 0) seen = start.last = st.done;
        }
        while (same()) {
            const batch: Any[] = (await api("GET", `/channels/${dm}/messages`, undefined, { after: seen, limit: "100" }) ?? [])
                .sort((a: Any, b: Any) => newer(a.id, b.id));
            if (!batch.length) break;
            for (const m of batch) {
                if (!same()) return n;
                if (copyable(m)) {
                    const part = partOf(m, dm);
                    const text = [...bundle.map(p => p.text), part.text].join("\n");
                    const files = bundle.reduce((k, p) => k + p.files.length, 0) + part.files.length;
                    if (bundle.length && (text.length > MAX_TEXT || files > MAX_FILES) && !await flush()) return n;
                    bundle.push(part);
                }
                seen = m.id;
            }
            if (batch.length < 100) break;
            await sleep(1500);
        }
        if (same()) await flush();
    } finally {
        running.delete(dm);
        if (again.delete(dm) && mirrorOf(dm)) schedule(dm, 5_000);
    }
    return n;
}

const copyable = (m: Any) => (m.type === 0 || m.type === 19) &&
    (m.content || m.attachments?.length || m.sticker_items?.length || m.message_snapshots?.length || m.embeds?.length);

async function post(target: string, parts: Part[]) {
    const lines = parts.map(p => p.text);
    const uploaded: Any[] = [];
    for (const a of parts.flatMap(p => p.files)) {
        const up = await upload(target, a, String(uploaded.length)).catch(e => (logger.warn("[Media Manager] upload failed", e), null));
        if (up) uploaded.push(up);
        else lines.push(a.url);
    }
    const chunks = split(lines.join("\n"), MAX_TEXT);
    const ids: string[] = [];
    for (let i = 0; i < chunks.length; i++) {
        const last = i === chunks.length - 1;
        if (i) await sleep(GAP + Math.random() * JITTER);
        const res = await api("POST", `/channels/${target}/messages`, {
            content: chunks[i],
            allowed_mentions: { parse: [] },
            ...(last && uploaded.length ? { attachments: uploaded } : {})
        });
        if (res?.id) ids.push(res.id);
    }
    notePosts(ids);
}

const MAX_BYTES = 25 * 1024 * 1024;

async function upload(target: string, a: Any, id: string) {
    if (a.size && a.size > MAX_BYTES) throw new Error("too big");
    const res = await fetch(a.url);
    if (!res.ok) throw new Error(`download ${res.status}`);
    const blob = await res.blob();
    if (blob.size > MAX_BYTES) throw new Error("too big");
    const filename = String(a.filename ?? "file").replace(/[^\w.-]+/g, "_").slice(-80) || "file";
    const slot = await api("POST", `/channels/${target}/attachments`, { files: [{ filename, file_size: blob.size, id }] });
    const att = slot?.attachments?.[0];
    if (!att?.upload_url) throw new Error("no upload slot");
    const put = await fetch(att.upload_url, { method: "PUT", body: blob, headers: { "Content-Type": a.content_type || "application/octet-stream" } });
    if (!put.ok) throw new Error(`upload ${put.status}`);
    return { id, filename, uploaded_filename: att.upload_filename };
}

function split(text: string, max: number) {
    const out: string[] = [];
    while (text.length > max) {
        let cut = text.lastIndexOf("\n", max);
        if (cut < max / 2) cut = max;
        out.push(text.slice(0, cut));
        text = text.slice(cut).replace(/^\n/, "");
    }
    out.push(text);
    return out;
}

export function channelLabel(id: string) {
    const c = ChannelStore?.getChannel?.(id);
    return c?.name ? `#${c.name}` : `channel ${id}`;
}
