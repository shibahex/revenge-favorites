import { React, ReactNative as RN } from "@vendetta/metro/common";
import { showInputAlert } from "@vendetta/ui/alerts";
import { showToast } from "@vendetta/ui/toasts";

import { openPage } from "../discord";
import {
    account, addFavorite, addFolder, addTag, changed, favKeyOf, getFolders, hiddenTagNames, onDataChange, savesToChannel, tagsOf, toggleTag, unlistedTags
} from "../data";
import { saveLink } from "../channel";
import { favLink, Media } from "../media";

import { C } from "../theme";

const styles = RN.StyleSheet.create({
    section: { color: C.muted, fontSize: 12, fontWeight: "700", textTransform: "uppercase", paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
    row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.bg },
    label: { flex: 1, color: C.text, fontSize: 16 },
    action: { flex: 1, color: C.brand, fontSize: 16, fontWeight: "600" },
    sub: { color: C.muted, fontSize: 13, paddingHorizontal: 16, paddingVertical: 12 }
});

function Row({ label, value, onPress }: { key?: string; label: string; value?: boolean; onPress(): void; }) {
    return (
        <RN.Pressable style={styles.row} onPress={onPress}>
            <RN.Text style={value == null ? styles.action : styles.label}>{label}</RN.Text>
            {value != null && (
                <RN.Switch value={value} onValueChange={onPress} trackColor={{ false: C.surfaceHi, true: C.brand }} thumbColor="#fff" />
            )}
        </RN.Pressable>
    );
}

interface Props {
    media: Media[];
    /** favorite (if not yet) when the first tag is ticked; private = phone-only */
    favorite?: "discord" | "private";
}

function TagPicker({ media, favorite }: Props) {
    const [, setTick] = React.useState(0);
    React.useEffect(() => onDataChange(() => setTick(t => t + 1)), []);

    /*
     * Going to the favorites channel: nothing is posted while you tick. Tags collect on the phone and
     * the favorite is posted once, with all of them, when this screen closes.
     */
    const [deferred] = React.useState(() =>
        favorite === "discord" && savesToChannel() ? media.filter(m => !favKeyOf(m)) : []);
    const ticked = React.useRef(false);
    const pendingKey = (m: Media) => `pending:${favLink(m.url)}`;
    const isDeferred = (m: Media) => deferred.includes(m);

    // tags are stored under the favorite's key, which is known before Discord has saved it
    const keyOf = (m: Media) => isDeferred(m) ? pendingKey(m) : favKeyOf(m) ?? (favorite === "private" ? m.url : favLink(m.url));
    const keys = () => media.map(keyOf);

    React.useEffect(() => () => {
        if (!deferred.length) return;
        const hidden = hiddenTagNames();
        const a = account();
        const posts = deferred.map(m => {
            const tags = (a.tags[pendingKey(m)] ?? []).filter((t: string) => !hidden.has(t));
            delete a.tags[pendingKey(m)];
            return ticked.current && !favKeyOf(m) ? saveLink(favLink(m.url), tags) : null;
        }).filter(Boolean);
        changed();
        if (!posts.length) return;
        Promise.all(posts).then(
            () => showToast(posts.length > 1 ? `Saved ${posts.length} to your favorites channel` : "Saved to your favorites channel"),
            e => showToast(`Couldn't save to the favorites channel: ${e?.message ?? e}`)
        );
    }, []);

    const tick = (tag: string) => {
        ticked.current = true;
        if (favorite) {
            const fresh = media.filter(m => !isDeferred(m) && !favKeyOf(m));
            fresh.forEach(m => addFavorite(m, favorite === "private"));
            if (fresh.length) showToast(favorite === "private" ? "Saved as a local favorite" : "Favorited");
        }
        toggleTag(keys(), tag);
    };

    const newTag = (folder = "") => showInputAlert({
        title: folder ? `New tag in ${folder}` : "New tag",
        placeholder: "e.g. Reactions",
        confirmText: "Create",
        cancelText: "Cancel",
        onConfirm: (name: string) => {
            const tag = addTag(name, folder);
            if (tag && !keys().every(k => tagsOf(k).includes(tag))) tick(tag);
        }
    });

    const newFolder = () => showInputAlert({
        title: "New folder",
        placeholder: "e.g. Anime",
        confirmText: "Create",
        cancelText: "Cancel",
        onConfirm: (name: string) => { if (addFolder(name)) newTag(name.trim()); }
    });

    const folders = getFolders();
    // computed once per screen: walking every favorite on each tick would be slow
    const [unlisted] = React.useState(unlistedTags);
    const has = (tag: string) => keys().every(k => tagsOf(k).includes(tag));

    return (
        <RN.ScrollView style={{ flex: 1, backgroundColor: C.bg }}>
            {!folders.length && !unlisted.length && <RN.Text style={styles.sub}>No tags yet. Create one below.</RN.Text>}
            {folders.map(f => (
                <RN.View key={f.name || "\0"}>
                    <RN.Text style={styles.section}>{f.name ? (f.hidden ? "🔒 " : "") + f.name : "Tags"}</RN.Text>
                    {f.tags.map(t => <Row key={t.name} label={t.name} value={has(t.name)} onPress={() => tick(t.name)} />)}
                    {!!f.name && <Row label={`+ New tag in ${f.name}`} onPress={() => newTag(f.name)} />}
                </RN.View>
            ))}
            {!!unlisted.length && (
                <RN.View>
                    <RN.Text style={styles.section}>{folders.length ? "Other tags on your favorites" : "Tags"}</RN.Text>
                    {unlisted.map(t => <Row key={t} label={t} value={has(t)} onPress={() => tick(t)} />)}
                </RN.View>
            )}
            <RN.View style={{ height: 16 }} />
            <Row label="+ New tag" onPress={() => newTag()} />
            <Row label="+ New folder" onPress={newFolder} />
        </RN.ScrollView>
    );
}

export function openTagPicker(media: Media[], favorite?: Props["favorite"]) {
    const title = favorite === "private" ? "Local favorite with tag" : favorite ? "Favorite with tag" : "Tags";
    openPage(title, () => <TagPicker media={media} favorite={favorite} />);
}
