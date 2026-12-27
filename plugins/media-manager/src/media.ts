// Finding media in messages, the favorite key Discord uses, and small preview urls.
// Mirrors the desktop (Vencord) FavoriteSaver/FastFavorites logic so both sides agree.

type Any = Record<string, any>;

export interface Media {
    /** key Discord files the favorite under */
    url: string;
    /** what to load */
    src: string;
    width: number;
    height: number;
    video?: boolean;
    gif?: boolean;
    /** chat the message is in */
    channelId?: string;
    /** who posted it */
    authorId?: string;
}

const DISCORD_CDN = /^https?:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\//;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(\?|$)/i;

/** Discord-hosted files are filed without the expiring ?ex=&is=&hm= part, like Discord does. */
export const favLink = (url: string) => DISCORD_CDN.test(url) ? url.split(/[?#]/)[0] : url;

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0];

/** The messages a forward carries (the app's records and the API use different names). */
export const forwardedOf = (message: Any | undefined): Any[] =>
    [...(message?.messageSnapshots ?? message?.message_snapshots ?? [])].map((s: Any) => s?.message).filter(Boolean);

/** Pictures, videos and GIFs in a message (attachments + embeds), forwarded ones included. */
export function mediaOf(message: Any | undefined): Media[] {
    const out: Media[] = [];
    if (!message) return out;
    for (const inner of forwardedOf(message)) {
        out.push(...mediaOf({ ...inner, channel_id: undefined, author: undefined, messageSnapshots: undefined, message_snapshots: undefined }));
    }
    for (const a of message.attachments ?? []) {
        if (!a?.url) continue;
        const type: string = a.content_type ?? a.contentType ?? "";
        const name: string = a.filename ?? a.url;
        const gif = type === "image/gif" || (!type && /\.gif(\?|$)/i.test(name));
        const image = type ? type.startsWith("image/") : /\.(png|jpe?g|webp|avif|gif)(\?|$)/i.test(name);
        const video = type ? type.startsWith("video/") : VIDEO_EXT.test(name);
        if (!image && !video) continue;
        out.push({
            url: favLink(a.url),
            src: a.proxy_url ?? a.proxyURL ?? a.url,
            width: a.width ?? 0,
            height: a.height ?? 0,
            video: video || undefined,
            gif: gif || undefined
        });
    }
    for (const e of message.embeds ?? []) {
        const type = e?.type;
        if (type === "image") {
            const img = e.image ?? e.thumbnail;
            const url = img?.url ?? e.url;
            if (!img || !url) continue;
            out.push({
                url: favLink(url),
                src: img.proxyURL ?? img.proxy_url ?? url,
                width: img.width ?? 0,
                height: img.height ?? 0,
                gif: /\.gif(\?|$)/i.test(url) || undefined
            });
        } else if (type === "gifv" && e.url && e.video) {
            const v = e.video;
            out.push({ url: e.url, src: v.proxyURL ?? v.proxy_url ?? v.url, width: v.width ?? 0, height: v.height ?? 0, video: true, gif: true });
        } else if (type === "video" && e.video?.url && !e.provider && VIDEO_EXT.test(e.video.url)) {
            const v = e.video;
            out.push({ url: favLink(v.url), src: v.proxyURL ?? v.proxy_url ?? v.url, width: v.width ?? 0, height: v.height ?? 0, video: true });
        }
    }
    // same file twice (attachment + embed) -> once
    const seen = new Set<string>();
    const channelId: string | undefined = message.channel_id;
    const authorId: string | undefined = message.author?.id;
    return out.filter(m => !seen.has(pathOf(m.url)) && !!seen.add(pathOf(m.url))).map(m => ({ ...m, channelId, authorId }));
}

/**
 * The key this media is saved under in `favs`, or null. Discord-hosted files are matched by file
 * path, since the same file appears under cdn./media. hosts and with or without expiring params.
 */
export function findKey(m: { url: string; src?: string; }, favs: Record<string, any>, extra?: (url: string) => boolean): string | null {
    for (const u of [m.url, m.src]) if (u && (favs[u] || extra?.(u))) return u;
    const paths = [m.url, m.src].filter((u): u is string => !!u && DISCORD_CDN.test(u)).map(pathOf);
    if (!paths.length) return null;
    for (const key of Object.keys(favs)) {
        if (DISCORD_CDN.test(key) && paths.includes(pathOf(key))) return key;
    }
    return null;
}

/* ---------- previews through Discord's media proxy (KBs instead of MBs) ---------- */

const PROXY = /^https:\/\/(?:cdn\.discordapp\.com\/(?:ephemeral-)?attachments|media\.discordapp\.net\/(?:ephemeral-)?attachments|images-ext-\d\.discordapp\.net\/external|media\.discordapp\.net\/external)\//;
const MAX = 300;

/** Small still image (first frame) for Discord-hosted media, or null when there's none. */
export function stillUrl(src: string, w: number, h: number): string | null {
    if (!PROXY.test(src) || !w || !h) return null;
    const ext = src.split(/[?#]/)[0].split(".").pop()?.toLowerCase() ?? "";
    if (!/^(gif|png|jpe?g|webp|avif|mp4|webm|mov|m4v)$/.test(ext)) return null;
    const scale = Math.min(1, MAX / Math.max(w, h));
    const [base, query = ""] = src.split("?");
    const params = query.split("&").filter(p => p && !/^(format|animated|width|height)=/.test(p));
    params.push("format=webp", `width=${Math.max(1, Math.round(w * scale))}`, `height=${Math.max(1, Math.round(h * scale))}`);
    return `${base.replace("://cdn.discordapp.com/", "://media.discordapp.net/")}?${params.join("&")}`;
}

export const isVideoUrl = (url: string) => VIDEO_EXT.test(url);

/**
 * What a grid tile shows: a tiny still for Discord-hosted media, Tenor's "tinygif" / Giphy's 200w
 * for those (images can't play mp4), the image itself otherwise. Null = nothing showable.
 */
export function tileUrl(src: string, w: number, h: number): string | null {
    const still = stillUrl(src, w, h);
    if (still) return still;
    const tenor = src.match(/^(https:\/\/media\d?\.tenor\.com\/[\w-]{12})\w{4}\/([^?#/]+?)(?:\.\w+)?(?:[?#].*)?$/);
    if (tenor) return `${tenor[1]}AAAM/${tenor[2]}.gif`;
    const giphy = src.match(/^(https:\/\/(?:media\d?|i)\.giphy\.com\/media\/(?:v1\.[^/]+\/)?[\w-]+\/)giphy\.(gif|mp4|webp)/);
    if (giphy) return `${giphy[1]}200w.gif`;
    return isVideoUrl(src) ? null : src;
}
