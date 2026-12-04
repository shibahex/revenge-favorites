
// Tags ride along inside Discord's own favorites (which Discord syncs between devices), as a
// "#mm=tag1,tag2;" ending on each favorite's media link. Browsers never send the # part, so the
// media still loads, and the link you send in chat (the favorite's key) isn't touched.
// The ";" closes it, so anything other code tacks on afterwards (like "&width=") is ignored.
// Same file in the phone plugin.

const OURS = /#mm=([A-Za-z0-9%\-_.!~*'(),]*);/;
/** older "#__tag1__tag2" format, read once and replaced */
const LEGACY = /#__([^#]*)$/;
/** characters that can't be in a tag name (junk from the older format) */
const JUNK = /[&?=;#,:[\]\n]/g;

const dec = (t: string) => {
    try { return decodeURIComponent(t); } catch { return t; }
};
/** "asian&&&&" -> "asian" */
export const cleanTag = (t: string) => t.replace(JUNK, "").trim();

export const encodeTags = (tags: string[]) => [...new Set(tags)].sort().map(encodeURIComponent).join(",");
export const decodeTags = (s: string) => [...new Set(s.split(",").map(t => cleanTag(dec(t))).filter(Boolean))];

/** The link without our tags, and the tags (null when there are none). foreign = some other # we leave alone. */
export function splitSrc(src: string): { base: string; tags: string[] | null; foreign: boolean; } {
    const i = src.indexOf("#");
    if (i === -1) return { base: src, tags: null, foreign: false };
    const frag = src.slice(i);
    const m = frag.match(OURS);
    if (m) return { base: src.slice(0, i), tags: decodeTags(m[1]), foreign: false };
    const old = frag.match(LEGACY);
    if (old) return { base: src.slice(0, i), tags: decodeTags(old[1].split(/[&?=]/)[0].split("__").join(",")), foreign: false };
    return { base: src, tags: null, foreign: true };
}

export const withTags = (base: string, tags: string[]) => tags.length ? `${base}#mm=${encodeTags(tags)};` : base;

export const stripTags = (src: string) => {
    const s = splitSrc(src);
    return s.foreign ? src : s.base;
};

/** For comparing: "Funny" and "funny" are the same tag. */
const canon = (tags: string[]) => encodeTags(tags.map(t => t.toLowerCase()));

/** What a favorite looked like after the last sync: r = in Discord, l = here. */
export interface Synced { r: string; l: string; }

export interface SyncIO {
    favs(): Record<string, { src?: string; }>;
    /** tags to share for this favorite (hidden folders' tags left out) */
    localTags(key: string): string[];
    /** the other device changed this favorite's tags */
    applyRemote(key: string, tags: string[]): void;
    /** key -> new src */
    write(changes: Record<string, string>): void;
    last: Record<string, Synced | string>;
    saveLast(): void;
}

/**
 * One sync pass. Tags in Discord that changed since the last sync came from the other device and
 * are taken as-is; tags changed here get written. Taking the other device's tags never writes
 * anything back, so two devices that name or filter tags a bit differently can't loop.
 */
export function syncOnce(io: SyncIO) {
    const favs = io.favs();
    const writes: Record<string, string> = {};
    let dirty = false;
    for (const [key, g] of Object.entries(favs)) {
        const { base, tags, foreign } = splitSrc(g.src ?? key);
        if (foreign) continue;
        const remoteTags = tags ?? [];
        const r = canon(remoteTags);
        const raw = io.last[key];
        const prev = typeof raw === "string" ? undefined : raw;
        if (prev && r !== prev.r) {
            io.applyRemote(key, remoteTags);
            io.last[key] = { r, l: canon(io.localTags(key)) };
            dirty = true;
            continue;
        }
        let local = io.localTags(key);
        if (!prev && remoteTags.length && canon(local) !== r) {
            io.applyRemote(key, [...local, ...remoteTags]);
            local = io.localTags(key);
        }
        const l = canon(local);
        if (prev && l === prev.l) continue; // nothing changed on either side
        let nextR = r;
        // also rewrites links still in the old format
        const want = withTags(base, local);
        if (l !== r || want !== (g.src ?? key)) {
            if (want !== (g.src ?? key)) writes[key] = want;
            nextR = l;
        }
        io.last[key] = { r: nextR, l };
        dirty = true;
    }
    for (const k of Object.keys(io.last)) if (!(k in favs)) {
        delete io.last[k];
        dirty = true;
    }
    if (Object.keys(writes).length) io.write(writes);
    if (dirty) io.saveLast();
    return Object.keys(writes).length;
}
