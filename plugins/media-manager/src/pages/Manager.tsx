import { React, ReactNative as RN } from "@vendetta/metro/common";
import { showToast } from "@vendetta/ui/toasts";

import { clearReply, currentChannelId, goBack, pendingReply, onFavsChange, refreshFavs, previewMedia, saveToPhone, sendsAsFile, sendToCurrentChannel, sendVideoFile, showOptions } from "../discord";
import { findSentHere, isDm, onSentChange, sentIn } from "../sent";
import {
    account, Fav, getFolders, hasHidden, isLocked, isUnlocked, makePrivate, makePublic, moveToChannel, onDataChange,
    removeFavorite, setUnlocked, tagsOf, visibleFavorites
} from "../data";
import { favoritesChannel, onChannelChange, refreshIfStale } from "../channel";
import { tileUrl } from "../media";
import { C } from "../theme";
import { openTagPicker } from "./TagPicker";

/** GIFs (files, Tenor, Giphy) get the ▶ too: the grid only shows them still. */
const GIF = /\.gif(?:[?#]|$)|^https:\/\/(?:media\d?\.)?tenor\.com\/|^https:\/\/tenor\.com\/view\/|giphy\.com\//i;
const playable = (f: Fav) => f.video || GIF.test(f.src) || GIF.test(f.url);

const ALL = "\0all", UNTAGGED = "\0untagged", PRIVATE = "\0private", CHANNEL = "\0channel", SENT = "\0sent";
const COLUMNS = 3;
const GAP = 4;

const styles = RN.StyleSheet.create({
    root: { flex: 1, backgroundColor: C.bg },
    search: {
        margin: 8,
        marginBottom: 4,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 10,
        backgroundColor: C.surface,
        color: C.text,
        fontSize: 15
    },
    chips: { flexGrow: 0, paddingHorizontal: 6, paddingVertical: 4 },
    chip: {
        flexDirection: "row",
        alignItems: "center",
        marginHorizontal: 3,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 16,
        backgroundColor: C.surface
    },
    chipOn: { backgroundColor: C.brand },
    chipText: { color: C.text, fontSize: 13, fontWeight: "600" },
    chipTextOn: { color: "#fff" },
    chipCount: { color: C.muted, fontSize: 11, marginLeft: 5 },
    chipCountOn: { color: "rgba(255,255,255,0.8)" },
    tile: { margin: GAP / 2, borderRadius: 8, overflow: "hidden", backgroundColor: C.surface },
    chanBadge: { backgroundColor: "rgba(35,165,90,0.9)" },
    badge: {
        position: "absolute",
        top: 4,
        left: 4,
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        backgroundColor: "rgba(88,101,242,0.9)"
    },
    badgeText: { color: "#fff", fontSize: 10, fontWeight: "700" },
    sentBadge: { position: "absolute", top: 4, right: 4, width: 18, height: 18, borderRadius: 9, backgroundColor: C.green, alignItems: "center", justifyContent: "center" },
    sentMark: { color: "#fff", fontSize: 11, fontWeight: "900" },
    tags: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        paddingHorizontal: 5,
        paddingVertical: 3,
        backgroundColor: "rgba(0,0,0,0.55)"
    },
    tagsText: { color: "#fff", fontSize: 10 },
    play: {
        position: "absolute",
        top: 0,
        right: 0,
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center"
    },
    playCircle: {
        width: 30,
        height: 30,
        borderRadius: 15,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(0,0,0,0.55)"
    },
    playText: { color: "#fff", fontSize: 14, marginLeft: 2 },
    noPreview: { flex: 1, alignItems: "center", justifyContent: "center" },
    noPreviewText: { color: C.muted, fontSize: 12 },
    empty: { padding: 24, textAlign: "center", color: C.muted },
    bar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingBottom: 4 },
    barText: { flex: 1, color: C.muted, fontSize: 12 },
    lock: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: C.surface },
    lockText: { color: C.text, fontSize: 12, fontWeight: "600" }
});

function useRefresh(chatId: string) {
    const [, setTick] = React.useState(0);
    React.useEffect(() => {
        const bump = () => setTick(t => t + 1);
        const a = onDataChange(bump);
        const b = onFavsChange(bump);
        const c = onChannelChange(bump);
        const d = onSentChange(bump);
        refreshFavs(true); // pick up favorites added on the PC
        refreshIfStale();
        findSentHere(chatId);
        return () => { a(); b(); c(); d(); };
    }, []);
}

function Chip({ label, count, on, onPress }: { key?: string; label: string; count?: number; on: boolean; onPress(): void; }) {
    return (
        <RN.Pressable style={[styles.chip, on && styles.chipOn]} onPress={onPress}>
            <RN.Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</RN.Text>
            {count != null && <RN.Text style={[styles.chipCount, on && styles.chipCountOn]}>{count}</RN.Text>}
        </RN.Pressable>
    );
}

const Tile = React.memo(({ fav, size, tagLine, sent, onPress, onLongPress }: {
    fav: Fav; size: number; tagLine: string; sent: boolean; onPress(f: Fav): void; onLongPress(f: Fav): void;
}) => {
    const uri = tileUrl(fav.src, fav.width, fav.height);
    const [failed, setFailed] = React.useState(false);
    return (
        <RN.Pressable style={[styles.tile, { width: size, height: size }]} onPress={() => onPress(fav)} onLongPress={() => onLongPress(fav)}>
            {uri && !failed
                ? <RN.Image source={{ uri }} style={{ width: size, height: size }} resizeMode="cover" onError={() => setFailed(true)} />
                : <RN.View style={styles.noPreview}><RN.Text style={styles.noPreviewText}>{failed ? "Unavailable" : fav.video ? "Video" : "No preview"}</RN.Text></RN.View>}
            {playable(fav) && (
                // its own button: tap ▶ to watch, tap anywhere else to send
                <RN.Pressable style={styles.play} hitSlop={6} onPress={() => previewMedia(fav)}>
                    <RN.View style={styles.playCircle}><RN.Text style={styles.playText}>▶</RN.Text></RN.View>
                </RN.Pressable>
            )}
            {sent && <RN.View style={[styles.sentBadge, playable(fav) && { right: 44 }]}><RN.Text style={styles.sentMark}>✓</RN.Text></RN.View>}
            {fav.private && <RN.View style={styles.badge}><RN.Text style={styles.badgeText}>LOCAL</RN.Text></RN.View>}
            {fav.channel && <RN.View style={[styles.badge, styles.chanBadge]}><RN.Text style={styles.badgeText}>CHANNEL</RN.Text></RN.View>}
            {!!tagLine && <RN.View style={styles.tags}><RN.Text style={styles.tagsText} numberOfLines={1}>{tagLine}</RN.Text></RN.View>}
        </RN.Pressable>
    );
});

function tileMenu(fav: Fav) {
    const priv = fav.private;
    const preview = { label: playable(fav) ? "Play" : "View", onPress: () => previewMedia(fav) };
    if (fav.channel) return showOptions(tagsOf(fav.url).join(", ") || "Favorite", [
        preview,
        { label: "Tags…", onPress: () => openTagPicker([fav]) },
        ...(account().noSave ? [] : [{
            label: "Save to phone",
            onPress: () => saveToPhone(fav.src, fav.video).then(() => showToast("Saved"), e => showToast(String(e?.message ?? e)))
        }]),
        { label: "Remove from favorites channel", isDestructive: true, onPress: () => { removeFavorite(fav.url); showToast("Removed from your favorites channel"); } }
    ]);
    showOptions(tagsOf(fav.url).join(", ") || "Favorite", [
        preview,
        { label: "Tags…", onPress: () => openTagPicker([fav]) },
        ...(favoritesChannel() && !priv ? [{
            label: "Move to favorites channel (frees Discord space)",
            onPress: () => moveToChannel(fav).then(() => showToast("Moved to your favorites channel"), e => showToast(String(e?.message ?? e)))
        }] : []),
        {
            label: priv ? "Move to Discord favorites (synced)" : "Make local (this phone only)",
            onPress: () => { priv ? makePublic(fav.url) : makePrivate(fav.url); showToast(priv ? "Moved to Discord favorites" : "Moved to local favorites"); }
        },
        ...(account().noSave ? [] : [{
            label: "Save to phone",
            onPress: () => saveToPhone(fav.src, fav.video).then(() => showToast("Saved"), e => showToast(String(e?.message ?? e)))
        }]),
        { label: "Remove from favorites", isDestructive: true, onPress: () => { removeFavorite(fav.url); showToast("Removed from favorites"); } }
    ]);
}

export function Manager() {
    // the chat the manager was opened from: "sent here" is only for DMs
    const [chatId] = React.useState<string>(() => currentChannelId() ?? "");
    const inDm = !!chatId && isDm(chatId);
    useRefresh(chatId);
    const [filter, setFilter] = React.useState(ALL);
    const [folder, setFolder] = React.useState<string | null>(null);
    const [query, setQuery] = React.useState("");
    const { width } = RN.useWindowDimensions();
    const size = Math.floor((width - GAP * (COLUMNS + 1)) / COLUMNS);

    // hidden folders lock again when you leave
    React.useEffect(() => () => setUnlocked(false), []);

    const favs = visibleFavorites();
    const folders = getFolders();
    const counts = new Map<string, number>();
    let untagged = 0, privCount = 0, chanCount = 0, sentCount = 0;
    for (const f of favs) {
        const t = tagsOf(f.url);
        if (!t.length) untagged++;
        if (f.private) privCount++;
        if (f.channel) chanCount++;
        if (inDm && sentIn(f.url, chatId)) sentCount++;
        for (const x of t) counts.set(x, (counts.get(x) ?? 0) + 1);
    }

    const q = query.trim().toLowerCase();
    const folderTags = folder != null ? new Set(folders.find(f => f.name === folder)?.tags.map(t => t.name)) : null;
    const shown = favs.filter(f => {
        const t = tagsOf(f.url);
        if (filter === UNTAGGED && t.length) return false;
        if (filter === PRIVATE && !f.private) return false;
        if (filter === CHANNEL && !f.channel) return false;
        if (filter === SENT && !(inDm && sentIn(f.url, chatId))) return false;
        if (filter !== ALL && filter !== UNTAGGED && filter !== PRIVATE && filter !== CHANNEL && filter !== SENT && !t.includes(filter)) return false;
        if (folderTags && filter === ALL && !t.some(x => folderTags.has(x))) return false;
        if (q && !(t.join(" ") + " " + decodeURIComponent(f.url)).toLowerCase().includes(q)) return false;
        return true;
    });

    const send = React.useCallback((f: Fav) => {
        let channelId: string;
        try {
            channelId = currentChannelId();
        } catch (e: any) {
            showToast(String(e?.message ?? e));
            return;
        }
        // reply to whatever you were replying to before opening this
        const reply = pendingReply(channelId);
        if (reply) clearReply(channelId);
        goBack();
        const asLink = () => sendToCurrentChannel(f.url, channelId, reply);
        const sending: Promise<unknown> = sendsAsFile(f.url)
            ? sendVideoFile(channelId, f.url, () => showToast("Uploading video…"), reply).then((ok): unknown => ok || asLink(), (e): unknown => {
                showToast(`Couldn't upload (${e?.message ?? e}), sending the link`);
                return asLink();
            })
            : asLink();
        Promise.resolve(sending).catch((e: any) => showToast(String(e?.message ?? e)));
    }, []);

    const listed = folder != null ? folders.find(f => f.name === folder)?.tags ?? [] : folders.flatMap(f => f.tags);
    // tags on favorites that aren't in this phone's tag list yet (e.g. written into channel posts on the PC)
    const unlisted = folder != null ? [] : [...counts.keys()]
        .filter(n => !listed.some(t => t.name.toLowerCase() === n.toLowerCase()))
        .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
        .map(name => ({ name }));
    const visibleTags = [...listed, ...unlisted];

    return (
        <RN.View style={styles.root}>
            <RN.TextInput
                style={styles.search}
                placeholder="Search tags or links…"
                placeholderTextColor={C.muted}
                value={query}
                onChangeText={setQuery}
            />
            <RN.View style={styles.bar}>
                <RN.Text style={styles.barText}>{shown.length} of {favs.length} · tap to send · hold for options{inDm ? " · ✓ = sent here" : ""}</RN.Text>
                {hasHidden() && (
                    <RN.Pressable style={styles.lock} onPress={() => setUnlocked(!isUnlocked())}>
                        <RN.Text style={styles.lockText}>{isLocked() ? "🔒 Hidden" : "🔓 Shown"}</RN.Text>
                    </RN.Pressable>
                )}
            </RN.View>
            {folders.some(f => f.name) && (
                <RN.ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips}>
                    <Chip label="All folders" on={folder == null} onPress={() => { setFolder(null); setFilter(ALL); }} />
                    {folders.filter(f => f.name).map(f => (
                        <Chip key={f.name} label={(f.hidden ? "🔒 " : "") + f.name} on={folder === f.name} onPress={() => { setFolder(f.name); setFilter(ALL); }} />
                    ))}
                </RN.ScrollView>
            )}
            <RN.ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips}>
                <Chip label="All" count={favs.length} on={filter === ALL} onPress={() => setFilter(ALL)} />
                <Chip label="Untagged" count={untagged} on={filter === UNTAGGED} onPress={() => setFilter(UNTAGGED)} />
                {privCount > 0 && <Chip label="Local" count={privCount} on={filter === PRIVATE} onPress={() => setFilter(PRIVATE)} />}
                {chanCount > 0 && <Chip label="Channel" count={chanCount} on={filter === CHANNEL} onPress={() => setFilter(CHANNEL)} />}
                {inDm && sentCount > 0 && <Chip label="✓ Sent here" count={sentCount} on={filter === SENT} onPress={() => setFilter(filter === SENT ? ALL : SENT)} />}
                {visibleTags.map(t => (
                    <Chip key={t.name} label={t.name} count={counts.get(t.name) ?? 0} on={filter === t.name} onPress={() => setFilter(filter === t.name ? ALL : t.name)} />
                ))}
            </RN.ScrollView>
            <RN.FlatList
                data={shown}
                keyExtractor={(f: Fav) => f.url}
                numColumns={COLUMNS}
                contentContainerStyle={{ padding: GAP / 2 }}
                initialNumToRender={18}
                maxToRenderPerBatch={18}
                windowSize={7}
                removeClippedSubviews
                // with columns, FlatList asks per row (not per tile): getting this wrong makes scrolling jump
                getItemLayout={(_: any, row: number) => ({ length: size + GAP, offset: GAP / 2 + (size + GAP) * row, index: row })}
                renderItem={({ item }: { item: Fav; }) => (
                    <Tile fav={item} size={size} tagLine={tagsOf(item.url).join(" · ")} sent={inDm && sentIn(item.url, chatId)} onPress={send} onLongPress={tileMenu} />
                )}
                ListEmptyComponent={<RN.Text style={styles.empty}>Nothing here.</RN.Text>}
            />
        </RN.View>
    );
}
