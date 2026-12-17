
// Tag sync between devices through a file in your favorites channel. Same file in the phone plugin.
//
// Each device remembers what the file and its own tags looked like at the last sync. Something
// that changed in the file since then came from the other device and is taken as-is; something
// that changed here is written. Taking the other device's changes never writes anything back, so
// two devices that see tags a bit differently can't keep overwriting each other.

export const SYNC_TYPE = "media-manager-sync";
export const SYNC_FILE = "media-manager-sync.txt";

export interface SyncFile {
    type: typeof SYNC_TYPE;
    v: 1;
    at: number;
    rules: string;
    /** favorite link -> tags */
    tags: Record<string, string[]>;
    /** Discord's favorites are full: new favorites go to the channel */
    full?: boolean;
}

/** What the file (r) and this device (l) looked like after the last sync. */
export interface Seen { r: string; l: string; }
export interface Snapshot { rules?: Seen; tags: Record<string, Seen>; }

export interface SyncIO {
    /** links this device has tags for (or could) */
    keys(): string[];
    localTags(key: string): string[];
    applyTags(key: string, tags: string[]): void;
    localRules(): string;
    /** replace the folder/tag list */
    setRules(rules: string): void;
    /** add the other list's folders/tags that are missing here */
    mergeRules(rules: string): void;
}

const canon = (tags: string[]) => [...new Set(tags.map(t => t.trim().toLowerCase()).filter(Boolean))].sort().join(",");

/** A pass that would clear tags from more favorites than this is refused (see syncPass). */
const massLimit = (tagged: number) => Math.max(25, Math.floor(tagged * 0.3));

/**
 * One sync pass. `remote` is the newest sync file (null if there is none yet). Returns the file to
 * write (null if nothing changed here) and the new snapshot to keep. `blocked` says why a pass
 * was refused (nothing applied, nothing written, snapshot unchanged).
 *
 * Safety: a missing file is never read as "everything was deleted" (a failed or empty channel
 * read looked exactly like that once and wiped every tag), and a pass that would clear tags from
 * a large share of the favorites at once, from either side, is refused.
 */
export function syncPass(io: SyncIO, remote: SyncFile | null, snap: Snapshot | null, full = false): { file: SyncFile | null; snapshot: Snapshot; blocked?: string; } {
    // synced before but no file now: the read failed or the file is gone; never treat that as a deletion
    if (!remote && snap) return { file: null, snapshot: snap, blocked: "no sync file found (keeping everything as is)" };
    const first = !snap;

    if (snap) {
        let tagged = 0, remoteClears = 0, localClears = 0;
        const keys = new Set([...io.keys(), ...Object.keys(remote?.tags ?? {})]);
        for (const key of keys) {
            const p = snap.tags[key];
            const lc = canon(io.localTags(key));
            const rc = canon(remote?.tags[key] ?? []);
            if (lc) tagged++;
            if (!p) continue;
            if (rc !== p.r && !rc && lc) remoteClears++;
            else if (rc === p.r && lc !== p.l && !lc && p.l) localClears++;
        }
        const limit = massLimit(Math.max(tagged, Object.keys(remote?.tags ?? {}).length));
        if (remoteClears > limit) return { file: null, snapshot: snap, blocked: `the sync file would clear tags from ${remoteClears} favorites at once (refused)` };
        if (localClears > limit) return { file: null, snapshot: snap, blocked: `${localClears} favorites lost their tags here at once (refused to sync that)` };
    }
    const prev: Snapshot = snap ?? { tags: {} };
    const next: Snapshot = { tags: {} };
    const out: Record<string, string[]> = { ...(remote?.tags ?? {}) };
    let write = !remote;

    // folders + tag list
    const rr = remote?.rules ?? "";
    const seenRules = prev.rules;
    if (!seenRules) {
        if (rr && rr !== io.localRules()) io.mergeRules(rr);
        const lr = io.localRules();
        if (lr !== rr) write = true;
        next.rules = { r: lr, l: lr };
    } else if (rr !== seenRules.r) {
        if (rr !== io.localRules()) io.setRules(rr);
        next.rules = { r: rr, l: io.localRules() };
    } else if (io.localRules() !== seenRules.l) {
        write = true;
        next.rules = { r: io.localRules(), l: io.localRules() };
    } else {
        next.rules = seenRules;
    }
    const rules = next.rules.r === rr ? rr : io.localRules();

    // tags per favorite
    const keys = new Set([...io.keys(), ...Object.keys(remote?.tags ?? {})]);
    for (const key of keys) {
        const r = remote?.tags[key] ?? [];
        const rc = canon(r);
        const p = first ? undefined : prev.tags[key];
        let l = io.localTags(key);
        if (p && rc !== p.r) {
            // changed on the other device
            if (rc !== canon(l)) io.applyTags(key, r);
            next.tags[key] = { r: rc, l: canon(io.localTags(key)) };
            continue;
        }
        if (!p && r.length && canon(l) !== rc) {
            // first time seeing this one on both sides: keep tags from both
            io.applyTags(key, [...l, ...r]);
            l = io.localTags(key);
        }
        const lc = canon(l);
        if (p && lc === p.l) {
            next.tags[key] = p;
            continue;
        }
        if (lc !== rc) {
            write = true;
            if (l.length) out[key] = l;
            else delete out[key];
            next.tags[key] = { r: lc, l: lc };
        } else {
            next.tags[key] = { r: rc, l: lc };
        }
    }
    if (!!remote?.full !== full) write = true;

    const file: SyncFile | null = write ? { type: SYNC_TYPE, v: 1, at: Date.now(), rules, tags: out, full } : null;
    return { file, snapshot: next };
}
