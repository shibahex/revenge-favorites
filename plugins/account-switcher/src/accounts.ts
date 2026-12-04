// Saved accounts + switching. Tokens live in this plugin's storage on the phone only.

import { logger } from "@vendetta";
import { findByProps, findByStoreName } from "@vendetta/metro";
import { FluxDispatcher } from "@vendetta/metro/common";
import { storage } from "@vendetta/plugin";
import { showToast } from "@vendetta/ui/toasts";

type Any = Record<string, any>;

export interface Account {
    id: string;
    username: string;
    globalName?: string;
    avatar?: string | null;
    token: string;
    lastUsed: number;
}

const UserStore = findByStoreName("UserStore") as Any;
const AuthStore = findByStoreName("AuthenticationStore") as Any;

storage.accounts ??= {};
storage.remember ??= true;

const listeners = new Set<() => void>();
export const onAccountsChange = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const changed = () => listeners.forEach(fn => fn());

export const accounts = (): Account[] =>
    Object.values<Account>(storage.accounts).sort((a, b) => b.lastUsed - a.lastUsed);

export const currentId = (): string => UserStore?.getCurrentUser?.()?.id ?? AuthStore?.getId?.() ?? "";

export const avatarUrl = (a: Pick<Account, "id" | "avatar">) => a.avatar
    ? `https://cdn.discordapp.com/avatars/${a.id}/${a.avatar}.png?size=96`
    : `https://cdn.discordapp.com/embed/avatars/${(BigInt(a.id) >> 22n) % 6n}.png`;

function currentToken(): string | null {
    return AuthStore?.getToken?.() ?? findByProps("getToken", "setToken")?.getToken?.() ?? null;
}

/** Remembers (or refreshes) the account you're logged into now. */
export function saveCurrent() {
    if (!storage.remember) return;
    const user = UserStore?.getCurrentUser?.();
    const token = currentToken();
    if (!user?.id || !token) return;
    storage.accounts[user.id] = {
        id: user.id,
        username: user.username,
        globalName: user.globalName ?? user.global_name,
        avatar: user.avatar,
        token,
        lastUsed: Date.now()
    };
    changed();
}

export function forget(id: string) {
    delete storage.accounts[id];
    changed();
}

export function forgetAll() {
    storage.accounts = {};
    changed();
}

export async function switchTo(id: string) {
    const target = storage.accounts[id] as Account | undefined;
    if (!target) return;
    if (id === currentId()) {
        showToast(`Already on ${target.username}`);
        return;
    }
    saveCurrent(); // keep the account we're leaving up to date
    const auth = findByProps("switchAccountToken") as Any;
    try {
        showToast(`Switching to ${target.globalName || target.username}…`);
        let ok: any = true;
        if (typeof auth?.switchAccountToken === "function") ok = await auth.switchAccountToken(target.token);
        else await findByProps("loginToken")?.loginToken?.(target.token);
        if (ok === false) throw new Error("token rejected");
        storage.accounts[id] = { ...target, lastUsed: Date.now() };
        changed();
    } catch (e) {
        logger.error("[Account Switcher] switch failed", e);
        showToast(`Couldn't switch: ${target.username}'s login may have expired. Log into it again to re-save it.`);
    }
}

/**
 * Shows the login screen without logging the current account out on Discord's servers
 * (its saved token keeps working), so you can add another account.
 */
export function addAccount() {
    saveCurrent();
    try {
        FluxDispatcher.dispatch({ type: "LOGOUT", isSwitchingAccount: true, userId: currentId() || undefined });
    } catch (e) {
        logger.error("[Account Switcher] local logout failed", e);
    }
    try {
        findByProps("getRootNavigationRef")?.getRootNavigationRef?.()?.reset?.({ index: 0, routes: [{ name: "auth" }] });
    } catch { }
}

/* ---------- remember accounts as you log into them ---------- */

const onConnect = () => setTimeout(saveCurrent, 500);

export function start() {
    FluxDispatcher.subscribe("CONNECTION_OPEN", onConnect);
    saveCurrent();
}

export function stop() {
    FluxDispatcher.unsubscribe("CONNECTION_OPEN", onConnect);
}
