import { clipboard, NavigationNative, React, ReactNative as RN } from "@vendetta/metro/common";
import { showConfirmationAlert, showInputAlert } from "@vendetta/ui/alerts";
import { Forms } from "@vendetta/ui/components";
import { findByStoreName } from "@vendetta/metro";
import { showToast } from "@vendetta/ui/toasts";

import { account, allFavorites, changed, exportParts, getFolders, importData, onDataChange } from "./data";
import { currentUser, openPage, pickTextFile, showOptions } from "./discord";
import { favoritesChannel, getChannelFavs, reloadChannel } from "./channel";
import { Manager } from "./pages/Manager";
import { discordFull, syncNow } from "./phoneSync";

const { FormSection, FormRow, FormSwitchRow, FormText } = Forms as any;
const ChannelStore = findByStoreName("ChannelStore") as any;

function runImport(text: string) {
    try {
        const r = importData(text);
        if (r.waiting) return void showToast(r.waiting);
        showToast(`Imported: ${r.tagged} tag${r.tagged === 1 ? "" : "s"} on favorites, ${r.newTags} new tag names, ${r.priv} local`);
    } catch (e: any) {
        showToast(e?.message ?? "Import failed");
    }
}

export default function Settings() {
    const [, setTick] = React.useState(0);
    React.useEffect(() => onDataChange(() => setTick(t => t + 1)), []);
    const navigation = NavigationNative.useNavigation();
    const a = account();
    const user = currentUser();
    const tagNames = getFolders(true).reduce((n, f) => n + f.tags.length, 0);

    return (
        <RN.ScrollView style={{ flex: 1 }}>
            <FormSection title={`Account: ${user?.username ?? "unknown"}`}>
                <FormText style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
                    {allFavorites().length} favorites · {tagNames} tags · {a.private.length} local (only on this phone). Each account has its own tags.
                </FormText>
                <FormRow label="Open Media Manager" onPress={() => openPage("Media Manager", () => <Manager />, navigation)} />
            </FormSection>

            <FormSection title="Move tags between PC and phone">
                <FormRow
                    label="Import from clipboard"
                    subLabel="Copy the export from Vesktop (Media Manager → Export for phone), then tap here. Adds to what's here, never removes."
                    onPress={async () => {
                        const text = await clipboard.getString();
                        if (text?.trim()) runImport(text);
                        else showInputAlert({ title: "Paste export", placeholder: "Paste here", confirmText: "Import", cancelText: "Cancel", onConfirm: runImport });
                    }}
                />
                <FormRow
                    label="Import from file…"
                    subLabel="Pick the export file (Vesktop: Media Manager → Save export file…), e.g. from Downloads."
                    onPress={async () => {
                        try {
                            const text = await pickTextFile();
                            if (text) runImport(text);
                        } catch (e: any) {
                            showToast(e?.message ?? "Couldn't read that file");
                        }
                    }}
                />
                <FormRow
                    label="Paste export manually…"
                    onPress={() => showInputAlert({ title: "Paste export", placeholder: "Paste here", confirmText: "Import", cancelText: "Cancel", onConfirm: runImport })}
                />
                <FormRow
                    label="Copy export for PC"
                    subLabel="Copies this phone's tags, folders and local favorites. Import it in Vesktop's Media Manager."
                    onPress={() => {
                        const parts = exportParts();
                        if (parts.length === 1) {
                            clipboard.setString(parts[0]);
                            showToast(`Copied export (${Math.ceil(parts[0].length / 1024)} KB)`);
                            return;
                        }
                        showOptions(`Export is in ${parts.length} parts`, parts.map((p, i) => ({
                            label: `Copy part ${i + 1} of ${parts.length}`,
                            onPress: () => { clipboard.setString(p); showToast(`Copied part ${i + 1}. Import it in Vesktop, then copy the next.`); }
                        })));
                    }}
                />
            </FormSection>

            <FormSection title="Favorites channel + sync">
                <FormText style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
                    {favoritesChannel()
                        ? `Using #${ChannelStore?.getChannel?.(favoritesChannel())?.name ?? favoritesChannel()} (${getChannelFavs().length} favorites there). Tags and folders sync with the PC through it.${discordFull() ? " Discord's favorites are full, so new favorites go there." : ""}`
                        : "Not set. Open the channel in your server (the same one the PC uses) and type /favchannel there."}
                </FormText>
                {!!favoritesChannel() && <>
                    <FormSwitchRow
                        label="Always save new favorites to the channel"
                        subLabel="Off: Discord favorites, and the channel once those are full."
                        value={a.saveTo === "channel"}
                        onValueChange={(v: boolean) => { a.saveTo = v ? "channel" : "discord"; changed(); }}
                    />
                    <FormRow label="Sync now" onPress={() => { syncNow(); showToast("Syncing…"); }} />
                    <FormRow label="Reload channel" onPress={() => { reloadChannel(); showToast("Reloading…"); }} />
                </>}
            </FormSection>

            <FormSection title="Saving to phone">
                <FormSwitchRow
                    label="Allow saving on this account"
                    subLabel="Off: no Save to phone options for this account."
                    value={!a.noSave}
                    onValueChange={(v: boolean) => { a.noSave = !v; changed(); }}
                />
                <FormSwitchRow
                    label="Also save when favoriting"
                    subLabel="Favoriting (not private) also saves the file to your gallery."
                    disabled={!!a.noSave}
                    value={!!a.autoSave && !a.noSave}
                    onValueChange={(v: boolean) => { a.autoSave = v; changed(); }}
                />
            </FormSection>

            <FormSection title="Danger zone">
                <FormRow
                    label="Clear this account's tags and folders"
                    onPress={() => showConfirmationAlert({
                        title: "Clear tags?",
                        content: "Removes this account's tags and folders on this phone. Favorites themselves stay.",
                        confirmText: "Clear",
                        cancelText: "Cancel",
                        onConfirm: () => { a.rules = ""; a.tags = {}; changed(); }
                    })}
                />
            </FormSection>
        </RN.ScrollView>
    );
}
