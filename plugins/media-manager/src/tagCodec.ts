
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

export interface SyncIO {
    favs(): Record<string, { src?: string; }>;
    /** tags to share for this favorite (hidden folders' tags left out) */
    localTags(key: string): string[];
    /** the other device changed this favorite's tags */
    applyRemote(key: string, tags: string[]): void;
    /** key -> new src */
    write(changes: Record<string, string>): void;
    /** key -> encoded tags as of the last sync */
    last: Record<string, string>;
    saveLast(): void;
}

/**
 * One sync pass. A favorite whose tags in Discord differ from the last sync was changed on the
 * other device, so those win; the first time, both sides are merged. Then local tags get written.
 */
export function syncOnce(io: SyncIO) {
    const favs = io.favs();
    const writes: Record<string, string> = {};
    let dirty = false;
    for (const [key, g] of Object.entries(favs)) {
        const { base, tags, foreign } = splitSrc(g.src ?? key);
        if (foreign) continue;
        const remote = tags ?? "";
        const prev = io.last[key];
        if (prev !== undefined && remote !== prev) {
            io.applyRemote(key, decodeTags(remote));
            io.last[key] = remote;
            dirty = true;
            continue;
        }
        let local = encodeTags(io.localTags(key));
        if (prev === undefined && remote && remote !== local) {
            const merged = [...io.localTags(key), ...decodeTags(remote)];
            io.applyRemote(key, merged);
            local = encodeTags(merged);
        }
        if (local !== remote) writes[key] = local ? base + MARK + local : base;
        if (io.last[key] !== local) {
            io.last[key] = local;
            dirty = true;
        }
    }
    for (const k of Object.keys(io.last)) if (!(k in favs)) {
        delete io.last[k];
        dirty = true;
    }
    if (Object.keys(writes).length) io.write(writes);
    if (dirty) io.saveLast();
    return Object.keys(writes).length;
}
