// A "Switch Account" button under "Edit Profile" (You tab, and your own profile).
//
// Discord's design-system Button is patched: when it renders an "Edit Profile" button, ours is
// rendered right after it.

import { logger } from "@vendetta";
import { find } from "@vendetta/metro";
import { React, ReactNative as RN } from "@vendetta/metro/common";
import { after } from "@vendetta/patcher";

type Any = Record<string, any>;

const EDIT_PROFILE = /^edit\s*profile$/i;

/** The function behind a component (unwraps memo / forwardRef). */
function renderTarget(owner: Any, key: string): { holder: Any; key: string; } | null {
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

const textOf = (p: Any | undefined) => {
    const t = p?.text ?? p?.label ?? p?.accessibilityLabel ?? (typeof p?.children === "string" ? p.children : "");
    return typeof t === "string" ? t.trim() : "";
};

export function patchYouButton(onPress: () => void): () => void {
    const mod = find((m: Any) => m?.Button && Object.keys(m).length === 1) as Any;
    const target = mod && renderTarget(mod, "Button");
    if (!target) {
        logger.warn("[Account Switcher] Button component not found; no You-tab button");
        return () => { };
    }
    const Button = mod.Button;
    return after(target.key, target.holder, (args: any[], res: any) => {
        const props = args?.[0];
        if (!props || props.__accountSwitcher || !EDIT_PROFILE.test(textOf(props))) return res;
        const ours = React.createElement(Button, {
            ...props,
            __accountSwitcher: true,
            key: "account-switcher",
            text: "Switch Account",
            accessibilityLabel: "Switch Account",
            icon: undefined,
            onPress
        });
        // stack both in a column that takes Edit Profile's place, so they're the same width and line up
        return React.createElement(RN.View, {
            style: { flexDirection: "column", alignSelf: "stretch", flexGrow: props.grow ? 1 : undefined, flexShrink: 1, gap: 8 }
        }, res, ours);
    });
}
