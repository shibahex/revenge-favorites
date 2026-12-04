// Keeps tags in sync with the PC through Discord's own favorites sync (see tagCodec.ts).

import { logger } from "@vendetta";

import { account, addTag, changed, dataVersion, hiddenTagNames, onDataChange, tagNames, tagsOf } from "./data";
import { currentUserId, discordFavs, onFavsChange, updateFavs } from "./discord";
import { Synced, syncOnce } from "./tagCodec";

/** skip passes when neither favorites nor tags changed */
let seen: { favs: unknown; data: number; user: string; } | null = null;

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
        const last: Record<string, Synced | string> = { ...(a.synced ?? {}) };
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
            saveLast: () => { a.synced = last; }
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
    timer = setTimeout(() => syncNow(), 5000);
};

export function startSync() {
    offs.push(onDataChange(schedule), onFavsChange(schedule));
    schedule();
}

export function stopSync() {
    clearTimeout(timer);
    offs.splice(0).forEach(f => f());
}
