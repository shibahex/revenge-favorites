import { logger } from "@vendetta";
import { registerCommand } from "@vendetta/commands";
import { findByProps } from "@vendetta/metro";
import { showConfirmationAlert } from "@vendetta/ui/alerts";
import { showToast } from "@vendetta/ui/toasts";

import { accounts, addAccount, currentId, start, stop, switchTo } from "./accounts";
import { patchYouButton } from "./youButton";
import Settings from "./Settings";

let unregister: (() => void) | null = null;
let unpatchYou: (() => void) | null = null;

function pickAccount() {
    const others = accounts().filter(a => a.id !== currentId());
    const sheets = findByProps("showSimpleActionSheet") as any;
    sheets?.showSimpleActionSheet?.({
        key: "AccountSwitcher",
        header: { title: others.length ? "Switch account" : "No other saved accounts" },
        options: [
            ...others.map(a => ({ label: `${a.globalName || a.username} (@${a.username})`, onPress: () => switchTo(a.id) })),
            {
                label: "+ Add account",
                onPress: () => setTimeout(() => showConfirmationAlert({
                    title: "Add account",
                    content: "You'll go to the login screen. This account stays saved, so you can switch back.",
                    confirmText: "Continue",
                    cancelText: "Cancel",
                    onConfirm: addAccount
                }), 300)
            }
        ]
    });
}

export default {
    onLoad() {
        try {
            start();
            try { unpatchYou = patchYouButton(pickAccount); } catch (e) { logger.error("[Account Switcher] You-tab button failed", e); }
            unregister = registerCommand({
                name: "switch",
                displayName: "switch",
                description: "Switch to another saved Discord account",
                displayDescription: "Switch to another saved Discord account",
                options: [{
                    name: "account",
                    displayName: "account",
                    description: "Username (leave empty to pick from a list)",
                    displayDescription: "Username (leave empty to pick from a list)",
                    type: 3,
                    required: false
                }],
                applicationId: "-1",
                inputType: 1,
                type: 1,
                execute(args: any[]) {
                    const q = String(args?.find?.((a: any) => a.name === "account")?.value ?? "").toLowerCase().trim();
                    if (!q) return void pickAccount();
                    const hit = accounts().find(a => [a.username, a.globalName].some(n => n?.toLowerCase().includes(q)));
                    if (hit) switchTo(hit.id);
                    else showToast(`No saved account matching "${q}"`);
                }
            } as any);
        } catch (e) {
            logger.error("[Account Switcher] failed to start", e);
        }
    },
    onUnload() {
        stop();
        unpatchYou?.();
        unpatchYou = null;
        unregister?.();
        unregister = null;
    },
    settings: Settings
};
