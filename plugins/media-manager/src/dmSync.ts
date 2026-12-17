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

// The PC copies new messages after 2s; waiting longer here means the PC usually goes first and
// this side then sees the copy and skips it.
const onCreate = ({ message: m, optimistic }: Any) => {
    if (optimistic || !m?.channel_id || m.state === "SENDING" || !mirrorOf(m.channel_id)) return;
    schedule(m.channel_id, 10_000);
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

/** Newest original already copied into the target (by any device), or null. */
async function copiedUpTo(target: string, dm: string) {
    const link = new RegExp(`/channels/@me/${dm}/(\\d+)`);
    let before = "";
    for (let page = 0; page < 3; page++) {
        const msgs: Any[] = await api("GET", `/channels/${target}/messages`, undefined, { limit: "100", ...(before ? { before } : {}) });
        for (const m of msgs ?? []) {
            const hit = String(m.content ?? "").startsWith(MIRROR_MARK) && String(m.content).match(link);
            if (hit) return hit[1];
        }
        if (!msgs?.length || msgs.length < 100) break;
        before = msgs[msgs.length - 1].id;
        await sleep(800);
    }
    return null;
}

export async function catchUp(dm: string, progress?: (n: number) => void): Promise<number> {
    if (running.has(dm)) { again.add(dm); return 0; }
    running.add(dm);
    const me = currentUserId();
    let n = 0;
    try {
        const start = mirrorOf(dm);
        if (!start) return 0;
        const done = await copiedUpTo(start.target, dm).catch(() => null);
        if (done && newer(done, start.last) > 0) start.last = done;

        // storage hands out new wrapper objects, so "same mirror" is checked by its gen id
        const same = () => currentUserId() === me && mirrorOf(dm)?.gen === start.gen;
        while (same()) {
            const batch: Any[] = (await api("GET", `/channels/${dm}/messages`, undefined, { after: start.last, limit: "100" }) ?? [])
                .sort((a: Any, b: Any) => newer(a.id, b.id));
            if (!batch.length) break;
            for (const m of batch) {
                if (!same()) return n;
                if (copyable(m)) {
                    await copyMessage(m, dm, start.target);
                    n++;
                    start.copied++;
                    if (n % 50 === 0) progress?.(n);
                    await sleep(1200);
                }
                start.last = m.id;
            }
            if (batch.length < 100) break;
        }
    } finally {
        running.delete(dm);
        if (again.delete(dm) && mirrorOf(dm)) schedule(dm, 2_000);
    }
    return n;
}

const copyable = (m: Any) => (m.type === 0 || m.type === 19) &&
    (m.content || m.attachments?.length || m.sticker_items?.length || m.message_snapshots?.length || m.embeds?.length);

const nameOf = (u: Any) => u?.global_name || u?.username || "unknown";

async function copyMessage(m: Any, dm: string, target: string) {
    const snap = m.message_snapshots?.[0]?.message;
    const when = Math.floor(timeOf(m.id) / 1000);
    const header = `${MIRROR_MARK} **${nameOf(m.author)}** · <t:${when}:f>${m.edited_timestamp ? " · edited" : ""}${snap ? " · forwarded" : ""} · [jump](<https://discord.com/channels/@me/${dm}/${m.id}>)`;

    const lines: string[] = [];
    if (m.content) lines.push(m.content);
    if (snap?.content) lines.push(String(snap.content).split("\n").map((l: string) => `> ${l}`).join("\n"));
    for (const s of m.sticker_items ?? []) lines.push(`[sticker: ${s.name}]`);
    for (const e of m.embeds ?? []) if (e.url && !String(m.content ?? "").includes(e.url)) lines.push(e.url);

    const files = [...(m.attachments ?? []), ...(snap?.attachments ?? [])].slice(0, 10);
    const uploaded: Any[] = [];
    for (const a of files) {
        const up = await upload(target, a, String(uploaded.length)).catch(e => (logger.warn("[Media Manager] upload failed", e), null));
        if (up) uploaded.push(up);
        else lines.push(a.url);
    }

    const chunks = split([header, ...lines].join("\n"), 2000);
    for (let i = 0; i < chunks.length; i++) {
        const last = i === chunks.length - 1;
        await api("POST", `/channels/${target}/messages`, {
            content: chunks[i],
            allowed_mentions: { parse: [] },
            ...(last && uploaded.length ? { attachments: uploaded } : {})
        });
        if (!last) await sleep(1200);
    }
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
