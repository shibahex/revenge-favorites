// Keeps tags and folders in sync with the PC through the sync file in your favorites channel
// (see syncCore.ts, same as on the PC).

import { logger } from "@vendetta";

import { favoritesChannel, newestSync, onSyncMessage, postSyncFile, readSyncFile, SyncMessage } from "./channel";
import { account, addFolder, addTag, changed, hiddenTagNames, onDataChange, parseRules, setFolderHidden, tagNames, tagsOf } from "./data";
import { currentUserId, discordFavs } from "./discord";
import { findParts, isPacked, pack, unpack } from "./pack";
import { Snapshot, SYNC_FILE, SYNC_TYPE, SyncFile, syncPass } from "./syncCore";

let running = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastWritten = "";
let cached: { id: string; file: SyncFile; } | null = null;
const offs: (() => void)[] = [];

/** Discord's favorites are full (the PC found out): new favorites go to the channel. */
export const discordFull = () => !!cached?.file.full;

async function readFile(m: SyncMessage): Promise<SyncFile> {
    if (cached?.id === m.id) return cached.file;
    let text = await readSyncFile(m);
    if (isPacked(text)) text = unpack(findParts(text));
    const data = JSON.parse(text);
    if (data?.type !== SYNC_TYPE) throw new Error("not a sync file");
    cached = { id: m.id, file: data };
    return data;
}

async function run() {
    const ch = favoritesChannel();
    if (!ch || !currentUserId()) return;
    if (running) return void (again = true);
    running = true;
    try {
        const newest = newestSync();
        // never write over a file we couldn't read
        const remote = newest ? await readFile(newest) : null;
        const a = account() as any;
        a.chanSync ??= {};
        const snap: Snapshot | null = a.chanSync[ch] ?? null;
        const hidden = hiddenTagNames();
        let touched = false;
        const { file, snapshot } = syncPass({
            keys: () => Object.keys(discordFavs()),
            localTags: key => tagsOf(key).filter(t => !hidden.has(t)),
            applyTags(key, tags) {
                const keepHidden = tagsOf(key).filter(t => hidden.has(t));
                const names = tags.map(t => tagNames().find(n => n.toLowerCase() === t.toLowerCase()) ?? (addTag(t) || t));
                a.tags[key] = [...new Set([...names, ...keepHidden])];
                touched = true;
            },
            localRules: () => a.rules,
            setRules(rules) { a.rules = rules; touched = true; },
            mergeRules(rules) {
                const other = parseRules(rules);
                for (const f of other.folders) {
                    addFolder(f.name, f.hidden);
                    if (f.hidden) setFolderHidden(f.name, true);
                }
                for (const t of other.tags) addTag(t.name, t.folder, t.keywords);
            }
        }, remote, snap, !!remote?.full);
        if (file) {
            lastWritten = await postSyncFile(pack(JSON.stringify(file)).join("\n"), SYNC_FILE, "Media Manager sync (tags + folders). A newer one replaces this; don't edit it.");
            if (lastWritten) cached = { id: lastWritten, file };
        }
        // only after a successful write, or the next pass would undo this device's changes
        a.chanSync = { [ch]: snapshot };
        if (touched) changed();
    } catch (e) {
        logger.error("[Media Manager] sync failed", e);
    } finally {
        running = false;
        if (again) {
            again = false;
            schedule(3000);
        }
    }
}

function schedule(ms = 15_000) {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
}

export const syncNow = () => schedule(0);

export function startPhoneSync() {
    offs.push(
        onSyncMessage(newest => { if (newest && newest.id !== lastWritten) schedule(2000); }),
        onDataChange(() => schedule())
    );
}

export function stopPhoneSync() {
    clearTimeout(timer);
    offs.splice(0).forEach(f => f());
}
