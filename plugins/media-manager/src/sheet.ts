// Adds favorite rows to the message long-press menu (MessageLongPressActionSheet).

import { logger } from "@vendetta";
import { findByProps } from "@vendetta/metro";
import { React } from "@vendetta/metro/common";
import { Forms } from "@vendetta/ui/components";
import { showToast } from "@vendetta/ui/toasts";

import { account, addFavorite, favKeyOf, removeFavorite } from "./data";
import { hideActionSheet, openPage, saveToPhone } from "./discord";
import { mediaOf, Media } from "./media";
import { Manager } from "./pages/Manager";
import { openTagPicker } from "./pages/TagPicker";
import { patchMessageSheets } from "./sheetPatch";

type Any = Record<string, any>;


function findMessage(args: any[]): Any | undefined {
    for (const v of args ?? []) {
        if (v?.message?.id && v.message.channel_id) return v.message;
        if (v?.id && v?.channel_id && v?.author) return v;
    }
}

let RowComp: any;

/*
 * Opening a screen while the long-press menu is still closing gets it closed along with the menu,
 * so screens open only once the menu is really gone (its rows unmount), or after a safety timeout.
 */
let pending: (() => void) | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | undefined;
function runPending() {
    clearTimeout(pendingTimer);
    const fn = pending;
    pending = null;
    if (fn) setTimeout(fn, 250);
}
const later = (fn: () => void) => {
    pending = fn;
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(runPending, 1500);
};

/** Our rows, wrapped so we notice when the menu closes. */
function WatchedRow(props: Any) {
    React.useEffect(() => () => { if (pending) runPending(); }, []);
    return React.createElement(RowComp, props);
}

function row(label: string, onPress: () => void, key: string) {
    RowComp ??= (findByProps("ActionSheetRow") as Any)?.ActionSheetRow ?? (Forms as Any).FormRow;
    return React.createElement(WatchedRow, { key, label, onPress });
}

const describe = (m: Media[]) => {
    const kinds = new Set(m.map(x => x.gif ? "GIF" : x.video ? "video" : "picture"));
    const noun = kinds.size === 1 ? [...kinds][0] : "items";
    return m.length > 1 ? `${m.length} ${noun === "items" ? noun : noun + "s"}` : noun;
};

async function save(media: Media[]) {
    for (const m of media) await saveToPhone(m.src, !!m.video);
}

function favorite(media: Media[], privately: boolean) {
    media.filter(m => !favKeyOf(m)).forEach(m => addFavorite(m, privately));
    const what = describe(media);
    if (!privately && account().autoSave && !account().noSave)
        save(media).then(() => showToast(`Favorited ${what} and saved to phone`), () => showToast(`Favorited ${what} (couldn't save to phone)`));
    else showToast(privately ? `Saved ${what} as a local favorite` : `Favorited ${what}`);
}

function rowsFor(message: Any) {
    const media = mediaOf(message);
    const rows: any[] = [];
    if (media.length) {
        const fav = media.every(m => favKeyOf(m));
        const what = describe(media);
        if (!fav) {
            rows.push(row(`★ Favorite ${what}`, () => { hideActionSheet(); favorite(media, false); }, "fm-fav"));
            rows.push(row("★ Favorite with tag…", () => { hideActionSheet(); later(() => openTagPicker(media, "discord")); }, "fm-fav-tag"));
            rows.push(row("📱 Local favorite (this phone only)", () => { hideActionSheet(); favorite(media, true); }, "fm-fav-priv"));
        } else {
            rows.push(row("★ Favorited · Edit tags…", () => { hideActionSheet(); later(() => openTagPicker(media)); }, "fm-tags"));
            rows.push(row("Remove from favorites", () => {
                hideActionSheet();
                media.forEach(m => { const k = favKeyOf(m); if (k) removeFavorite(k); });
                showToast("Removed from favorites");
            }, "fm-unfav"));
        }
        if (!account().noSave) rows.push(row(`Save ${what} to phone`, () => {
            hideActionSheet();
            save(media).then(() => showToast("Saved to phone"), e => showToast(String(e?.message ?? e)));
        }, "fm-save"));
    }
    rows.push(row("Media Manager", () => { hideActionSheet(); later(() => openPage("Media Manager", () => React.createElement(Manager))); }, "fm-open"));
    return rows;
}

let cleanup: (() => void) | null = null;

export function patchMessageSheet() {
    cleanup = patchMessageSheets(rowsFor);
}

export function unpatchAll() {
    cleanup?.();
    cleanup = null;
}
