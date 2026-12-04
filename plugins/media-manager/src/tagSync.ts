// Keeps tags in sync with the PC through Discord's own favorites sync (see tagCodec.ts).

import { logger } from "@vendetta";

import { account, addTag, changed, hiddenTagNames, onDataChange, tagNames, tagsOf } from "./data";
import { currentUserId, discordFavs, onFavsChange, updateFavs } from "./discord";
import { syncOnce } from "./tagCodec";

let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
const offs: (() => void)[] = [];

const shared = (key: string) => {
    const hidden = hiddenTagNames();
    return tagsOf(key).filter(t => !hidden.has(t));
};

export function syncNow() {
    if (running || !currentUserId() || account().noSync) return 0;
    running = true;
    try {
        const a = account();
        a.synced ??= {};
        const last = { ...a.synced };
        let touched = false;
        const n = syncOnce({
            favs: discordFavs,
            localTags: shared,
            applyRemote(key, tags) {
                const names = tags.map(t => tagNames().find(n => n.toLowerCase() === t.toLowerCase()) ?? (addTag(t) || t));
                const hidden = hiddenTagNames();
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
    timer = setTimeout(syncNow, 3000);
};

export function startSync() {
    offs.push(onDataChange(schedule), onFavsChange(schedule));
    schedule();
}

export function stopSync() {
    clearTimeout(timer);
    offs.splice(0).forEach(f => f());
}
