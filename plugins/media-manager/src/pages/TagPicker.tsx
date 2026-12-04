import { React, ReactNative as RN } from "@vendetta/metro/common";
import { showInputAlert } from "@vendetta/ui/alerts";
import { Forms } from "@vendetta/ui/components";
import { showToast } from "@vendetta/ui/toasts";

import { openPage } from "../discord";
import { addFavorite, addFolder, addTag, favKeyOf, getFolders, onDataChange, tagsOf, toggleTag } from "../data";
import { Media } from "../media";

const { FormSection, FormSwitchRow, FormRow, FormDivider } = Forms as any;

interface Props {
    media: Media[];
    /** favorite (if not yet) when the first tag is ticked; private = phone-only */
    favorite?: "discord" | "private";
}

function TagPicker({ media, favorite }: Props) {
    const [, setTick] = React.useState(0);
    React.useEffect(() => onDataChange(() => setTick(t => t + 1)), []);

    // tags are stored under the favorite's key (which may differ from the message link)
    const keys = () => media.map(m => favKeyOf(m) ?? m.url);

    const tick = (tag: string) => {
        if (favorite) {
            const fresh = media.filter(m => !favKeyOf(m));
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
    const has = (tag: string) => keys().every(k => tagsOf(k).includes(tag));

    return (
        <RN.ScrollView style={{ flex: 1 }}>
            {!folders.length && <FormRow label="No tags yet" subLabel="Create one below." />}
            {folders.map(f => (
                <FormSection key={f.name || "\0"} title={f.name ? (f.hidden ? "🔒 " : "") + f.name : "Tags"}>
                    {f.tags.map(t => (
                        <FormSwitchRow key={t.name} label={t.name} value={has(t.name)} onValueChange={() => tick(t.name)} />
                    ))}
                    {f.name && <FormRow label={`+ New tag in ${f.name}`} onPress={() => newTag(f.name)} />}
                </FormSection>
            ))}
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
