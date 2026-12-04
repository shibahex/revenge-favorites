
// Tags ride along inside Discord's own favorites (which Discord syncs between devices), as a
// "#__tag1__tag2" ending on each favorite's media link. Browsers never send the # part, so the
// media still loads, and the link you send in chat (the favorite's key) isn't touched.
// Same file in the phone plugin.

export const MARK = "#__";

const enc = (t: string) => encodeURIComponent(t).replace(/_/g, "%5F");
const dec = (t: string) => {
    try { return decodeURIComponent(t); } catch { return t; }
};

/** Tags -> the text after "#__" (sorted so order never counts as a change). */
export const encodeTags = (tags: string[]) => [...new Set(tags)].sort().map(enc).join("__");
export const decodeTags = (s: string) => s ? s.split("__").filter(Boolean).map(dec) : [];

/** The link without our tags, and the tags (null when there are none). foreign = some other # we leave alone. */
export function splitSrc(src: string): { base: string; tags: string | null; foreign: boolean; } {
    const i = src.indexOf(MARK);
    if (i !== -1) return { base: src.slice(0, i), tags: src.slice(i + MARK.length), foreign: false };
    return { base: src, tags: null, foreign: src.includes("#") };
}

export const stripTags = (src: string) => {
    const i = src.indexOf(MARK);
    return i === -1 ? src : src.slice(0, i);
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
        const remoteTags = decodeTags(tags ?? "");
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
        if (l !== r) {
            const enc = encodeTags(local);
            writes[key] = enc ? base + MARK + enc : base;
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
