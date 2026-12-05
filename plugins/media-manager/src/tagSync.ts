// Keeps tags in sync with the PC through Discord's own favorites sync (see tagCodec.ts).

import { logger } from "@vendetta";

import { account, addTag, allTags, changed, dataVersion, hiddenTagNames, onDataChange, replaceTag, tagNames, tagsOf } from "./data";
import { currentUserId, discordFavs, onFavsChange, refreshFavs, updateFavs } from "./discord";
import { cleanTag, Synced, syncOnce } from "./tagCodec";

/** skip passes when neither favorites nor tags changed */
let seen: { favs: unknown; data: number; user: string; } | null = null;

let fixedFor = "";
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
const offs: (() => void)[] = [];


export function syncNow(force = false) {
    const user = currentUserId();
    if (running || !user || account().noSync) return 0;
    const favs = discordFavs();
    if (!force && seen?.favs === favs && seen.data === dataVersion() && seen.user === user) return 0;
    running = true;
    try {
        const a = account();
        if (fixedFor !== user) {
            fixedFor = user;
            try { fixBrokenTags(); } catch (e) { logger.error("[Media Manager] fixing tags failed", e); }
            if (a.synced) delete a.synced;
        }
        const last: Record<string, Synced | string> = { ...(a.synced2 ?? {}) };
        const hidden = hiddenTagNames();
        let touched = false;
        const n = syncOnce({
            favs: () => favs,
            localTags: key => tagsOf(key).filter(t => !hidden.has(t)),
            applyRemote(key, tags) {
                const names = tags.map(t => tagNames().find(n => n.toLowerCase() === t.toLowerCase()) ?? (addTag(t) || t));
                a.tags[key] = [...new Set([...names, ...tagsOf(key).filter(t => hidden.has(t))])];
                touched = true;
            },
            write(changes) {
                updateFavs(t => {
                    for (const [key, src] of Object.entries(changes)) if (t.gifs?.[key]) t.gifs[key].src = src;
                });
            },
            last,
            saveLast: () => { a.synced2 = last; }
        });
        if (touched) changed();
        seen = { favs: n ? null : favs, data: dataVersion(), user };
        return n;
    } catch (e) {
        logger.error("[Media Manager] tag sync failed", e);
        return 0;
    } finally {
        running = false;
    }
}

const schedule = () => {
    clearTimeout(timer);
    // write on top of the latest favorites, never an old copy
    timer = setTimeout(() => refreshFavs().then(() => syncNow()), 5000);
};

/** Tags the older sync format broke (like "asian&&&&") go back to their real name. */
function fixBrokenTags() {
    for (const t of allTags()) {
        const clean = cleanTag(t.name);
        if (clean && clean !== t.name) replaceTag(t.name, clean, t.folder);
    }
}

export function startSync() {
    offs.push(onDataChange(schedule), onFavsChange(schedule));
    schedule();
}

export function stopSync() {
    clearTimeout(timer);
    offs.splice(0).forEach(f => f());
}
