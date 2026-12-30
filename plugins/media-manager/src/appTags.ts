// Keeps the Reddit Favorites app's tag list up to date, so its popup can offer your tags. The app
// can't read the channel (it only has a webhook), so the list goes into a message it made itself.

import { logger } from "@vendetta";

import { channelReady, editHookMessage, favoritesChannel, onTagListMessage, TAG_LIST, tagListMessage } from "./channel";
import { allFavorites, hiddenTagNames, onDataChange, tagNames, tagsOf, unlistedTags } from "./data";

/** Discord's message limit is 2000 */
const MAX = 1900;
let timer: ReturnType<typeof setTimeout> | undefined;
let written = "";
const offs: (() => void)[] = [];

/** Most used first; tags in hidden folders stay out. */
function listText(): string {
    const hidden = hiddenTagNames();
    const counts = new Map<string, number>();
    for (const f of allFavorites()) for (const t of tagsOf(f.url)) counts.set(t, (counts.get(t) ?? 0) + 1);
    const names = [...new Set([...tagNames(), ...unlistedTags()])]
        .filter(t => !hidden.has(t) && !/[,\n]/.test(t))
        .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b));
    let text = "";
    for (const n of names) {
        if (text.length + n.length + 2 > MAX) break;
        text += (text ? ", " : "") + n;
    }
    return `${TAG_LIST} (for the Reddit Favorites app, leave this here)\n${text}`;
}

async function run() {
    if (!favoritesChannel()) return;
    try {
        if (!await channelReady()) return;
        const m = tagListMessage();
        if (!m) return;
        const text = listText();
        const key = m.id + text;
        if (key === written || text === m.content) return;
        await editHookMessage(m.hook, m.id, text);
        written = key;
    } catch (e) {
        logger.warn("[Media Manager] couldn't update the app's tag list", e);
    }
}

function schedule(ms = 10_000) {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
}

export function startAppTags() {
    offs.push(onDataChange(() => schedule()), onTagListMessage(() => schedule(2000)));
    schedule(15_000);
}

export function stopAppTags() {
    clearTimeout(timer);
    offs.splice(0).forEach(f => f());
}
