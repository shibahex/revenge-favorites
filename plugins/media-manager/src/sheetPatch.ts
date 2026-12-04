// Getting rows into Discord's message long-press menu, on current Android builds.
//
// - Android opens the message sheet directly (not always through openLazy), so the sheet
//   component itself is patched, found by its file path.
// - The rows live a few wrapper components below the sheet, so rendering is followed down
//   until the row group shows up, and our own section is placed after it.
// Approach ported from Unbound's plugins-shared action-sheet helpers.

import { logger } from "@vendetta";
import { findByProps } from "@vendetta/metro";
import { React } from "@vendetta/metro/common";
import { after, before } from "@vendetta/patcher";

type Any = Record<string, any>;
type Render = (props: Any, result: any) => void;

const SHEET_PATH = "modules/messages/native/long_press/LongPressMessageActionSheet.tsx";
const SHEET_KEY = "MessageLongPressActionSheet";
const SECTION_KEY = "media-manager-rows";
const MAX_DEPTH = 15;

let RowMod: any;

const isNode = (v: unknown): v is Any => typeof v === "object" && v !== null;

function nameOf(el: Any): string | undefined {
    const t = el.type;
    if (typeof t === "string") return t;
    if (typeof t === "function") return t.displayName ?? t.name;
    return t?.displayName ?? t?.name ?? t?.render?.displayName ?? t?.render?.name ?? t?.type?.displayName ?? t?.type?.name;
}

const isRow = (v: unknown) =>
    isNode(v) && !Array.isArray(v) && isNode(v.props) && typeof v.props.label === "string" && typeof v.props.onPress === "function";

function isRowGroup(v: unknown): boolean {
    if (!isNode(v) || Array.isArray(v)) return false;
    if (nameOf(v) === "ActionSheetRowGroup") return true;
    const c = v.props?.children;
    return typeof v.props?.hasIcons === "boolean" && Array.isArray(c) && c.length > 0 && c.every(isRow);
}

function findEl(node: unknown, pred: (el: Any) => boolean, depth = 0): Any | undefined {
    if (depth > MAX_DEPTH || !isNode(node)) return;
    if (Array.isArray(node)) {
        for (const c of node) {
            const hit = findEl(c, pred, depth + 1);
            if (hit) return hit;
        }
        return;
    }
    if (pred(node)) return node;
    return findEl(node.props?.children, pred, depth + 1);
}

function placeAfter(node: unknown, target: object, section: object, depth = 0): boolean {
    if (depth > MAX_DEPTH || !isNode(node)) return false;
    if (Array.isArray(node)) {
        const i = node.indexOf(target);
        if (i !== -1) {
            node.splice(i + 1, 0, section);
            return true;
        }
        return node.some(c => placeAfter(c, target, section, depth + 1));
    }
    const p = node.props;
    if (!p) return false;
    if (p.children === target) {
        p.children = [target, section];
        return true;
    }
    return placeAfter(p.children, target, section, depth + 1);
}

/** Adds our section after the sheet's first row group, once. Returns true when the rows are in. */
function insertSection(result: unknown, makeRows: () => any[]): boolean {
    if (findEl(result, el => el.key === SECTION_KEY)) return true;
    const group = findEl(result, isRowGroup);
    if (!group) return false;
    const Row = RowMod ??= (findByProps("ActionSheetRow") as Any)?.ActionSheetRow ?? null;
    const Group = Row?.Group ?? group.type;
    const rows = makeRows();
    if (!rows.length) return true;
    const section = React.createElement(Group, { key: SECTION_KEY, hasIcons: false }, ...rows);
    if (placeAfter(result, group, section)) return true;
    // the group is the root: turn it into a fragment of itself + our section
    try {
        const original = { ...group };
        group.type = React.Fragment;
        group.props = { children: [original, section] };
        return true;
    } catch {
        if (Array.isArray(group.props?.children)) group.props.children.push(...rows);
        return true;
    }
}

/**
 * Follows the sheet's render into the function components it renders (where the rows end up),
 * calling `visit` on every level until it reports the rows were placed.
 */
function followRender(result: unknown, visit: (r: unknown) => boolean) {
    const wrappers = new WeakMap<Function, Function>();
    const ours = new WeakSet<Function>();
    const render = (res: unknown, depth: number): unknown => {
        if (visit(res) || depth >= MAX_DEPTH || !isNode(res) || Array.isArray(res)) return res;
        const t = res.type;
        if (typeof t === "function" && !ours.has(t)) {
            let w = wrappers.get(t);
            if (!w) {
                w = (...args: any[]) => render((t as any)(...args), depth + 1);
                (w as any).displayName = t.displayName ?? t.name;
                wrappers.set(t, w);
                ours.add(w);
            }
            try { res.type = w; } catch { }
        }
        return res;
    };
    return render(result, 0);
}

/** The render function behind a component (unwraps memo / forwardRef). */
function renderTarget(owner: Any, key = "default"): { holder: Any; key: string; } | null {
    let holder = owner, prop = key, cur = owner?.[key];
    while (cur && typeof cur === "object") {
        const next = cur.type ? "type" : cur.render ? "render" : null;
        if (!next) break;
        holder = cur;
        prop = next;
        cur = cur[next];
    }
    return typeof cur === "function" ? { holder, key: prop } : null;
}

function findMessage(props: Any | undefined): Any | undefined {
    if (!props) return;
    if (props.message?.id) return props.message;
    for (const v of Object.values(props)) {
        if (isNode(v) && (v as Any).id && (v as Any).channel_id) return v as Any;
    }
}

/**
 * Calls `rowsFor(message)` whenever a message long-press sheet renders, and puts the rows it
 * returns into the sheet. Returns a cleanup function.
 */
export function patchMessageSheets(rowsFor: (message: Any) => any[]): () => void {
    const unpatches: (() => void)[] = [];
    const patched = new WeakSet<object>();
    let disposed = false;

    const decorate: Render = (props, result) => {
        const message = findMessage(props);
        if (!message) return;
        followRender(result, r => insertSection(r, () => rowsFor(message)));
    };

    const patchModule = (mod: Any | undefined) => {
        if (disposed || !mod || patched.has(mod)) return false;
        const target = renderTarget(mod);
        if (!target) return false;
        patched.add(mod);
        unpatches.push(after(target.key, target.holder, (args: any[], result: any) => {
            try { decorate(args?.[0] ?? {}, result); } catch (e) { logger.error("[Media Manager] sheet rows failed", e); }
            return result;
        }));
        return true;
    };

    // 1) Android: the sheet component itself, found by file path (loads on first long-press)
    const bunnyMetro = (globalThis as Any).bunny?.metro;
    const byPath = () => {
        try { return bunnyMetro?.findByFilePath?.(SHEET_PATH, false); } catch { return undefined; }
    };
    // looking a module up by path walks every module, so only retry a few times, spaced out
    if (!patchModule(byPath())) {
        // the sheet module may only load on the first long-press; keep a slow check going for 10 min
        const delays = [3000, 10000, 30000, ...Array(10).fill(60000)];
        let timer: ReturnType<typeof setTimeout>;
        const retry = () => {
            const d = delays.shift();
            if (disposed || d === undefined) return;
            timer = setTimeout(() => { if (!patchModule(byPath())) retry(); }, d);
        };
        retry();
        unpatches.push(() => clearTimeout(timer));
    }

    // 2) Sheets opened through openLazy (iOS, older builds)
    const lazy = findByProps("openLazy", "hideActionSheet") as Any;
    if (typeof lazy?.openLazy === "function") {
        unpatches.push(before("openLazy", lazy, ([sheet, key]: any[]) => {
            if (typeof key !== "string" || !key.endsWith(SHEET_KEY) || !sheet?.then) return;
            patchModule(byPath());
            sheet.then((mod: Any) => patchModule(mod)).catch(() => { });
        }));
    }

    return () => {
        disposed = true;
        for (const u of unpatches.splice(0)) {
            try { u(); } catch { }
        }
    };
}
