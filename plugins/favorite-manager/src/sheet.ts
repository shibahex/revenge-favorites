// Adds favorite rows to the message long-press menu (MessageLongPressActionSheet).

import { logger } from "@vendetta";
import { findByProps } from "@vendetta/metro";
import { React } from "@vendetta/metro/common";
import { after, before } from "@vendetta/patcher";
import { Forms } from "@vendetta/ui/components";
import { showToast } from "@vendetta/ui/toasts";
import { findInReactTree } from "@vendetta/utils";

import { account, addFavorite, favKeyOf, removeFavorite } from "./data";
import { hideActionSheet, openPage, saveToPhone } from "./discord";
import { mediaOf, Media } from "./media";
import { Manager } from "./pages/Manager";
import { openTagPicker } from "./pages/TagPicker";

type Any = Record<string, any>;

const unpatches: (() => void)[] = [];

function findMessage(args: any[]): Any | undefined {
    for (const v of args ?? []) {
        if (v?.message?.id && v.message.channel_id) return v.message;
        if (v?.id && v?.channel_id && v?.author) return v;
    }
}

function row(label: string, onPress: () => void, key: string) {
    const Row = (findByProps("ActionSheetRow") as Any)?.ActionSheetRow ?? (Forms as Any).FormRow;
    return React.createElement(Row, { key, label, onPress });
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
            rows.push(row("★ Favorite with tag…", () => { hideActionSheet(); openTagPicker(media, "discord"); }, "fm-fav-tag"));
            rows.push(row("📱 Local favorite (this phone only)", () => { hideActionSheet(); favorite(media, true); }, "fm-fav-priv"));
        } else {
            rows.push(row("★ Favorited · Edit tags…", () => { hideActionSheet(); openTagPicker(media); }, "fm-tags"));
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
    rows.push(row("Favorites manager", () => { hideActionSheet(); openPage("Favorites", () => React.createElement(Manager)); }, "fm-open"));
    return rows;
}

export function patchMessageSheet() {
    const lazy = findByProps("openLazy", "hideActionSheet") as Any;
    if (typeof lazy?.openLazy !== "function") {
        logger.warn("[Favorite Manager] action sheet module not found");
        return;
    }
    unpatches.push(before("openLazy", lazy, ([component, key, ...args]: any[]) => {
        if (key !== "MessageLongPressActionSheet") return;
        const message = findMessage(args);
        if (!message) return;
        Promise.resolve(component).then((instance: Any) => {
            if (!instance) return;
            const unpatch = after("default", instance, (_: any, rendered: any) => {
                try {
                    React.useEffect(() => () => unpatch(), []);
                    const rows = findInReactTree(rendered, (n: any) => Array.isArray(n) && n.some((c: any) => c?.type?.name === "ActionSheetRow"));
                    const extra = rowsFor(message);
                    if (Array.isArray(rows)) {
                        if (!rows.some((c: any) => c?.key === "fm-open")) rows.unshift(...extra);
                    } else {
                        // newer layouts group rows; append a group at the end of the sheet's children
                        const group = findInReactTree(rendered, (n: any) => Array.isArray(n?.props?.children) && n.props.children.some((c: any) => c?.type?.name?.includes?.("ActionSheetRow")));
                        if (group && !group.props.children.some((c: any) => c?.key === "fm-open")) group.props.children.unshift(...extra);
                    }
                } catch (e) {
                    logger.error("[Favorite Manager] couldn't add menu rows", e);
                }
                return rendered;
            });
            unpatches.push(unpatch);
        }).catch(e => logger.error("[Favorite Manager] action sheet failed", e));
    }));
}

export function unpatchAll() {
    while (unpatches.length) {
        try { unpatches.pop()!(); } catch { }
    }
}
