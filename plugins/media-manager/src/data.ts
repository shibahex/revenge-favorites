// Per-account data (tags, folders, local favorites, settings), stored in the plugin's own
// storage on the phone. Nothing here is uploaded anywhere.

import { storage } from "@vendetta/plugin";
import { showToast } from "@vendetta/ui/toasts";

import { channelFavOf, favoritesChannel, getChannelFavs, isChannelFav, removeFromChannel, saveLink, setChannelTags } from "./channel";
import { currentUserId, discordFavs, FavRecord, updateFavs } from "./discord";
import { favLink, findKey, Media } from "./media";
import { splitSrc, stripTags } from "./tagCodec";
import { findParts, isPacked, pack, Part, unpack } from "./pack";

type Any = Record<string, any>;

export interface PrivateFav { url: string; src: string; width: number; height: number; video: boolean; added: number; }

export interface Account {
    /** "[Folder]" / "[Folder] (hidden)" headers, then "Tag: keyword, keyword" lines (same format as desktop) */
    rules: string;
    /** url -> tags you picked */
    tags: Record<string, string[]>;
    private: PrivateFav[];
    /** don't save anything to the phone on this account */
    noSave?: boolean;
    /** also save to the phone whenever you favorite something */
    autoSave?: boolean;
    /** favorites channel id */
    channel?: string;
    /** "channel": new favorites always go to the favorites channel */
    saveTo?: "discord" | "channel";
}

/* ---------- change notifications (for screens) ---------- */

const listeners = new Set<() => void>();
let version = 0;
export const dataVersion = () => version;
export function onDataChange(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}
export function changed() {
    version++;
    listeners.forEach(fn => fn());
}

export function account(): Account {
    const id = currentUserId() || "unknown";
    storage.accounts ??= {};
    storage.accounts[id] ??= { rules: "", tags: {}, private: [] };
    const a = storage.accounts[id] as Account;
    a.tags ??= {};
    a.private ??= [];
    a.rules ??= "";
    // left over from tag sync (removed: it used up Discord's favorites space)
    for (const k of ["noSync", "synced", "synced2"]) if (k in a) delete (a as Any)[k];
    return a;
}

/* ---------- rules: folders + tags ---------- */

export interface Tag { name: string; folder: string; keywords: string[]; }
export interface Folder { name: string; hidden: boolean; tags: Tag[]; }

const HEADER = /^\[(.+)\]\s*(\(hidden\))?$/i;
const headerOf = (line: string) => {
    const m = line.trim().match(HEADER);
    return m ? { name: m[1].trim(), hidden: !!m[2] } : null;
};

let parsedFor: string | null = null;
let parsed: { tags: Tag[]; folders: { name: string; hidden: boolean; }[]; } = { tags: [], folders: [] };

export function parseRules(raw: string) {
    const tags: Tag[] = [];
    const folders: { name: string; hidden: boolean; }[] = [];
    const seen = new Set<string>();
    let folder = "";
    for (const rawLine of raw.split("\n")) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const h = headerOf(line);
        if (h) {
            folder = h.name;
            if (!folders.some(f => f.name === folder)) folders.push({ name: folder, hidden: h.hidden });
            continue;
        }
        const i = line.indexOf(":");
        const name = (i === -1 ? line : line.slice(0, i)).trim();
        if (!name || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        const keywords = i === -1 ? [] : line.slice(i + 1).split(",").map(k => k.trim().toLowerCase()).filter(Boolean);
        tags.push({ name, folder, keywords });
    }
    return { tags, folders };
}

function rules() {
    const raw = account().rules;
    if (raw !== parsedFor) {
        parsed = parseRules(raw);
        parsedFor = raw;
    }
    return parsed;
}

/* ---------- hidden folders ---------- */

let unlocked = false;
export const isUnlocked = () => unlocked;
export const hasHidden = () => rules().folders.some(f => f.hidden);
export const isLocked = () => !unlocked && hasHidden();
export function setUnlocked(v: boolean) {
    if (unlocked === v) return;
    unlocked = v;
    changed();
}

export function getFolders(includeHidden = !isLocked()): Folder[] {
    const { tags, folders } = rules();
    const loose = tags.filter(t => !t.folder);
    return [
        ...(loose.length ? [{ name: "", hidden: false, tags: loose }] : []),
        ...folders.filter(f => includeHidden || !f.hidden).map(f => ({ ...f, tags: tags.filter(t => t.folder === f.name) }))
    ];
}

export const hiddenTagNames = () => {
    const { tags, folders } = rules();
    const hidden = new Set(folders.filter(f => f.hidden).map(f => f.name));
    return new Set(tags.filter(t => hidden.has(t.folder)).map(t => t.name));
};

/* ---------- editing tags/folders ---------- */

const cleanName = (n: string) => n.replace(/[:\[\],#\n]/g, "").trim();

function setLines(lines: string[]) {
    account().rules = lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
    changed();
}

export function addFolder(raw: string, hidden = false) {
    const name = cleanName(raw);
    if (!name) return "";
    if (rules().folders.some(f => f.name === name)) return name;
    setLines([...account().rules.trimEnd().split("\n"), "", `[${name}]${hidden ? " (hidden)" : ""}`]);
    return name;
}

export const tagNames = () => rules().tags.map(t => t.name);

export function addTag(raw: string, folder = "", keywords: string[] = []) {
    const name = cleanName(raw);
    if (!name) return "";
    const existing = rules().tags.find(t => t.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing.name;
    const line = `${name}:${keywords.length ? " " + keywords.join(", ") : ""}`;
    const lines = account().rules.trimEnd().split("\n");
    const at = folder ? lines.findIndex(l => headerOf(l)?.name === folder) : -1;
    if (folder && at === -1) lines.push("", `[${folder}]`, line);
    else {
        let i = folder ? at + 1 : 0;
        while (i < lines.length && !headerOf(lines[i])) i++;
        while (i > (folder ? at + 1 : 0) && !lines[i - 1].trim()) i--;
        lines.splice(i, 0, line);
    }
    setLines(lines);
    return name;
}

/** Renames a tag on every favorite and drops the old name from the list (fixing broken names). */
export function replaceTag(from: string, to: string, folder = "") {
    const a = account();
    const target = tagNames().find(n => n.toLowerCase() === to.toLowerCase()) ?? (addTag(to, folder) || to);
    for (const [url, list] of Object.entries(a.tags)) {
        if (list.includes(from)) a.tags[url] = [...new Set(list.map(t => t === from ? target : t))];
    }
    for (const f of getChannelFavs()) {
        if (f.tags.includes(from)) setChannelTags(f.url, [...new Set(f.tags.map(t => t === from ? target : t))]);
    }
    setLines(a.rules.split("\n").filter(l => {
        const t = l.trim();
        if (!t || t.startsWith("#") || headerOf(t)) return true;
        return (t.includes(":") ? t.slice(0, t.indexOf(":")) : t).trim() !== from;
    }));
}

export const allTags = () => rules().tags;

export function setFolderHidden(folder: string, hidden: boolean) {
    setLines(account().rules.split("\n").map(l => headerOf(l)?.name === folder ? `[${folder}]${hidden ? " (hidden)" : ""}` : l));
}

/* ---------- tags on media ---------- */

/*
 * Tags the older tag sync wrote into Discord's favorites themselves ("#mm=a,b;" on the link).
 * Discord still syncs those, so they're the PC's tags even when the PC hasn't written a sync file.
 */
let embeddedFor: object | null = null;
let embedded = new Map<string, string[]>();
function embeddedTags(url: string): string[] | undefined {
    const favs = discordFavs();
    if (favs !== embeddedFor) {
        embedded = new Map();
        for (const [key, g] of Object.entries<FavRecord>(favs)) {
            const t = g?.src ? splitSrc(g.src).tags : null;
            if (t?.length) embedded.set(key, t);
        }
        embeddedFor = favs;
    }
    return embedded.get(url);
}

/** Tags you picked, the ones written into the favorite on the PC, or keyword matches on the link. */
export function tagsOf(url: string): string[] {
    const valid = rules().tags;
    const named = (t: string) => valid.find(v => v.name.toLowerCase() === t.toLowerCase())?.name ?? t;
    // favorites-channel ones: the tags live in their message
    const chan = channelFavOf(url);
    if (chan) return chan.tags.map(named);
    const own = account().tags[url];
    // keep tags missing from this phone's tag list (e.g. made on the PC) instead of hiding them
    if (own) return [...new Set(own.map(named))];
    const fromPc = embeddedTags(url);
    if (fromPc) return [...new Set(fromPc.map(named))];
    const hay = decodeURIComponent(url).toLowerCase().replace(/[^a-z0-9]+/g, " ");
    return valid.filter(t => t.keywords.some(k => ` ${hay} `.includes(` ${k} `))).map(t => t.name);
}

/** Tags on your favorites that aren't in the tag list (made on the PC, or the list hasn't synced), most used first. */
export function unlistedTags(): string[] {
    const listed = new Set(rules().tags.map(t => t.name.toLowerCase()));
    const counts = new Map<string, number>();
    for (const f of allFavorites())
        for (const t of tagsOf(f.url))
            if (!listed.has(t.toLowerCase())) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.keys()].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b));
}

export function setTags(url: string, tags: string[]) {
    if (isChannelFav(url)) setChannelTags(url, [...new Set(tags)]);
    else account().tags[url] = [...new Set(tags)];
    changed();
}

export function toggleTag(urls: string[], tag: string) {
    const all = urls.every(u => tagsOf(u).includes(tag));
    for (const u of urls) {
        const cur = tagsOf(u);
        const next = all ? cur.filter(t => t !== tag) : [...new Set([...cur, tag])];
        if (isChannelFav(u)) setChannelTags(u, next);
        else account().tags[u] = next;
    }
    changed();
}

/* ---------- favorites: Discord's + private ---------- */

export interface Fav { url: string; src: string; width: number; height: number; video: boolean; order: number; private?: boolean; channel?: boolean; }

export const isPrivate = (url: string) => account().private.some(p => p.url === url);

export function allFavorites(): Fav[] {
    const priv = account().private;
    const privUrls = new Set(priv.map(p => p.url));
    const discord = Object.entries<FavRecord>(discordFavs())
        .filter(([url]) => !privUrls.has(url))
        .map(([url, g]) => ({
            url,
            src: stripTags(g.src ?? url),
            width: g.width ?? 0,
            height: g.height ?? 0,
            video: g.format === 2,
            order: g.order ?? 0
        }))
        .sort((a, b) => b.order - a.order);
    const mine = [...priv].sort((a, b) => b.added - a.added)
        .map(p => ({ url: p.url, src: p.src, width: p.width, height: p.height, video: p.video, order: 1e15 + p.added, private: true }));
    const chan = getChannelFavs().filter(c => !privUrls.has(c.url))
        .map(c => ({ url: c.url, src: c.src, width: c.width, height: c.height, video: c.video, order: 1e14 + c.added, channel: true }));
    const chanUrls = new Set(chan.map(c => c.url));
    return [...mine, ...chan, ...discord.filter(d => !chanUrls.has(d.url))];
}

/** Favorites you can see right now (hidden folders' ones left out while locked). */
export function visibleFavorites(): Fav[] {
    const all = allFavorites();
    if (!isLocked()) return all;
    const hidden = hiddenTagNames();
    return all.filter(f => !tagsOf(f.url).some(t => hidden.has(t)));
}

/** The key `m` is favorited under (Discord or private), or null. */
export function favKeyOf(m: Media) {
    return findKey(m, discordFavs(), u => isPrivate(u) || isChannelFav(u));
}

/** Set by the sync: Discord's favorites are full, so new favorites go to the channel. */
let fullHint = () => false;
export const setFullHint = (fn: () => boolean) => { fullHint = fn; };
export const savesToChannel = () => !!favoritesChannel() && (account().saveTo === "channel" || fullHint());

/** Called with each new favorite (set by sent.ts: it's already in the chat it came from). */
let favoritedHook: (m: Media) => void = () => { };
export const onFavorited = (fn: (m: Media) => void) => { favoritedHook = fn; };

/** links being posted to the favorites channel right now (a second tap used to post it twice) */
const savingToChannel = new Set<string>();

export function addFavorite(m: Media, privately = false) {
    if (favKeyOf(m)) return;
    try { favoritedHook(m); } catch { }
    if (!privately && savesToChannel()) {
        const link = favLink(m.url);
        if (savingToChannel.has(link)) return;
        savingToChannel.add(link);
        saveLink(link, [])
            .catch(e => showToast(`Couldn't save to the favorites channel: ${e?.message ?? e}`))
            .finally(() => savingToChannel.delete(link));
        return;
    }
    if (privately) {
        account().private = [...account().private, { url: m.url, src: m.src, width: m.width, height: m.height, video: !!m.video, added: Date.now() }];
        changed();
        return;
    }
    const key = favLink(m.url);
    updateFavs(t => {
        t.gifs ??= {};
        const max = Math.max(0, ...Object.values<Any>(t.gifs).map(g => g.order ?? 0));
        t.gifs[key] = { format: m.video ? 2 : 1, src: m.src, width: m.width, height: m.height, order: max + 1 };
    });
}

export function removeFavorite(url: string) {
    if (isChannelFav(url)) {
        removeFromChannel([url]);
        return;
    }
    if (isPrivate(url)) {
        account().private = account().private.filter(p => p.url !== url);
        changed();
        return;
    }
    updateFavs(t => { delete t.gifs?.[url]; });
}

/** Puts a Discord favorite into the favorites channel (with its tags), then removes it from Discord's. */
export async function moveToChannel(fav: Fav) {
    const tags = tagsOf(fav.url).filter(t => !hiddenTagNames().has(t));
    await saveLink(fav.url, tags);
    updateFavs(t => { delete t.gifs?.[fav.url]; });
}

export function makePrivate(url: string) {
    const g = discordFavs()[url];
    if (!g) return;
    account().private = [...account().private, { url, src: g.src ?? url, width: g.width ?? 0, height: g.height ?? 0, video: g.format === 2, added: Date.now() }];
    changed();
    updateFavs(t => { delete t.gifs?.[url]; });
}

export function makePublic(url: string) {
    const p = account().private.find(x => x.url === url);
    if (!p) return;
    updateFavs(t => {
        t.gifs ??= {};
        const max = Math.max(0, ...Object.values<Any>(t.gifs).map(g => g.order ?? 0));
        t.gifs[url] = { format: p.video ? 2 : 1, src: p.src, width: p.width, height: p.height, order: max + 1 };
    });
    account().private = account().private.filter(x => x.url !== url);
    changed();
}

/* ---------- export / import (shared format with the desktop plugin) ---------- */

export const EXPORT_TYPE = "favorite-manager-export";

const SHORT: [string, string][] = [
    ["a:", "https://cdn.discordapp.com/attachments/"],
    ["m:", "https://media.discordapp.net/attachments/"],
    ["e:", "https://images-ext-1.discordapp.net/external/"],
    ["t:", "https://tenor.com/view/"],
    ["T:", "https://media.tenor.com/"]
];
const shorten = (u: string) => {
    for (const [s, long] of SHORT) if (u.startsWith(long)) return s + u.slice(long.length);
    return u;
};
const expand = (u: string) => {
    for (const [s, long] of SHORT) if (u.startsWith(s) && !u.startsWith("http")) return long + u.slice(s.length);
    return u;
};

/** Export as compact clipboard parts (usually just one). */
export const exportParts = () => pack(exportData());

export function exportData() {
    const a = account();
    const byTag: Record<string, string[]> = {};
    for (const f of allFavorites()) for (const t of tagsOf(f.url)) (byTag[t] ??= []).push(shorten(f.url));
    return JSON.stringify({
        type: EXPORT_TYPE,
        v: 1,
        rules: a.rules,
        tags: byTag,
        private: a.private.map(p => ({ ...p, url: shorten(p.url), src: shorten(p.src) }))
    });
}

/** Parts of a split export collected so far (cleared once complete). */
let pending: Part[] = [];

/**
 * Merges an export into this account. For split exports, call once per part: returns
 * { waiting } until every part has arrived. Throws if it isn't an export.
 */
export function importData(text: string): { newTags: number; tagged: number; priv: number; waiting?: string; } {
    if (isPacked(text)) {
        const got = findParts(text);
        if (pending.length && got.length && got[0].n !== pending[0].n) pending = [];
        for (const p of got) if (!pending.some(x => x.i === p.i)) pending.push(p);
        const n = pending[0]?.n ?? 0;
        if (pending.length < n) return { newTags: 0, tagged: 0, priv: 0, waiting: `Got part ${pending.map(p => p.i).sort().join(", ")} of ${n}. Copy the next part on the PC and import again.` };
        text = unpack(pending);
        pending = [];
    }
    const data = JSON.parse(text.trim());
    if (data?.type !== EXPORT_TYPE) throw new Error("That isn't a Media Manager export");
    const a = account();

    // folders + tags: take the list as-is if we have none, otherwise add what's missing
    let newTags = 0;
    if (!rules().tags.length && !rules().folders.length) {
        a.rules = String(data.rules ?? "");
        newTags = parseRules(a.rules).tags.length;
    } else {
        const incoming = parseRules(String(data.rules ?? ""));
        for (const f of incoming.folders) {
            addFolder(f.name, f.hidden);
        }
        for (const t of incoming.tags) {
            if (!rules().tags.some(x => x.name.toLowerCase() === t.name.toLowerCase())) newTags++;
            addTag(t.name, t.folder, t.keywords);
        }
    }

    let tagged = 0;
    for (const [tag, urls] of Object.entries<string[]>(data.tags ?? {})) {
        for (const short of urls) {
            const url = expand(short);
            const cur = a.tags[url] ?? tagsOf(url);
            if (cur.includes(tag)) continue;
            a.tags[url] = [...cur, tag];
            tagged++;
        }
    }

    let priv = 0;
    for (const p of data.private ?? []) {
        const url = expand(p.url);
        if (a.private.some(x => x.url === url)) continue;
        a.private = [...a.private, { ...p, url, src: expand(p.src), added: p.added ?? Date.now() }];
        priv++;
    }
    changed();
    return { newTags, tagged, priv };
}
