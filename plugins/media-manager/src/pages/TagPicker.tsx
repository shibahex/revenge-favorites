import { React, ReactNative as RN } from "@vendetta/metro/common";
import { showInputAlert } from "@vendetta/ui/alerts";
import { Forms } from "@vendetta/ui/components";
import { showToast } from "@vendetta/ui/toasts";

import { openPage } from "../discord";
import {
    account, addFavorite, addFolder, addTag, changed, favKeyOf, getFolders, hiddenTagNames, onDataChange, savesToChannel, tagsOf, toggleTag, unlistedTags
} from "../data";
import { saveLink } from "../channel";
import { favLink, Media } from "../media";

const { FormSection, FormSwitchRow, FormRow, FormDivider } = Forms as any;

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
        <RN.ScrollView style={{ flex: 1 }}>
            {!folders.length && !unlisted.length && <FormRow label="No tags yet" subLabel="Create one below." />}
            {folders.map(f => (
                <FormSection key={f.name || "\0"} title={f.name ? (f.hidden ? "🔒 " : "") + f.name : "Tags"}>
                    {f.tags.map(t => (
                        <FormSwitchRow key={t.name} label={t.name} value={has(t.name)} onValueChange={() => tick(t.name)} />
                    ))}
                    {f.name && <FormRow label={`+ New tag in ${f.name}`} onPress={() => newTag(f.name)} />}
                </FormSection>
            ))}
            {!!unlisted.length && (
                <FormSection title={folders.length ? "Other tags on your favorites" : "Tags"}>
                    {unlisted.map(t => (
                        <FormSwitchRow key={t} label={t} value={has(t)} onValueChange={() => tick(t)} />
                    ))}
                </FormSection>
            )}
            <FormDivider />
            <FormRow label="+ New tag" onPress={() => newTag()} />
            <FormRow label="+ New folder" onPress={newFolder} />
        </RN.ScrollView>
    );
}

export function openTagPicker(media: Media[], favorite?: Props["favorite"]) {
    const title = favorite === "private" ? "Local favorite with tag" : favorite ? "Favorite with tag" : "Tags";
    openPage(title, () => <TagPicker media={media} favorite={favorite} />);
}
