import { React, ReactNative as RN } from "@vendetta/metro/common";
import { storage } from "@vendetta/plugin";
import { showConfirmationAlert } from "@vendetta/ui/alerts";
import { Forms } from "@vendetta/ui/components";

import { accounts, addAccount, avatarUrl, currentId, forget, forgetAll, onAccountsChange, switchTo } from "./accounts";

const { FormSection, FormRow, FormSwitchRow, FormText } = Forms as any;

export default function Settings() {
    const [, setTick] = React.useState(0);
    React.useEffect(() => onAccountsChange(() => setTick(t => t + 1)), []);
    const me = currentId();
    const list = accounts();

    return (
        <RN.ScrollView style={{ flex: 1 }}>
            <FormSection title="Accounts">
                {!list.length && <FormRow label="No saved accounts yet" subLabel="The account you're on is saved automatically." />}
                {list.map(a => (
                    <FormRow
                        key={a.id}
                        label={(a.globalName || a.username) + (a.id === me ? "  ✓" : "")}
                        subLabel={a.id === me ? `@${a.username} · current` : `@${a.username} · tap to switch, hold to remove`}
                        leading={<RN.Image source={{ uri: avatarUrl(a) }} style={{ width: 32, height: 32, borderRadius: 16 }} />}
                        onPress={() => switchTo(a.id)}
                        onLongPress={() => showConfirmationAlert({
                            title: `Remove ${a.username}?`,
                            content: "Forgets this account's saved login on this phone. It stays logged in on Discord's servers until it expires.",
                            confirmText: "Remove",
                            cancelText: "Cancel",
                            onConfirm: () => forget(a.id)
                        })}
                    />
                ))}
                <FormRow
                    label="+ Add account"
                    subLabel="Opens the login screen. The current account stays saved (it isn't logged out on Discord's servers)."
                    onPress={() => showConfirmationAlert({
                        title: "Add an account?",
                        content: "You'll see the login screen. Log into the other account; both will then be in this list.",
                        confirmText: "Continue",
                        cancelText: "Cancel",
                        onConfirm: addAccount
                    })}
                />
            </FormSection>
            <FormSection title="Options">
                <FormSwitchRow
                    label="Remember accounts I log into"
                    value={storage.remember !== false}
                    onValueChange={(v: boolean) => { storage.remember = v; setTick(t => t + 1); }}
                />
                <FormText style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
                    Quick switch: type /switch in any chat. Saved logins are stored only on this phone, in this plugin's storage. Anyone (or any plugin) with access to it could use them, so only install plugins you trust.
                </FormText>
                <FormRow
                    label="Forget all saved accounts"
                    onPress={() => showConfirmationAlert({
                        title: "Forget all?",
                        content: "Removes every saved login from this phone. You stay logged into the current account.",
                        confirmText: "Forget all",
                        cancelText: "Cancel",
                        onConfirm: forgetAll
                    })}
                />
            </FormSection>
        </RN.ScrollView>
    );
}
