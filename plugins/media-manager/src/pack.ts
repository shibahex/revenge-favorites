// Compact export format shared by the PC and phone Media Manager:
//   "MMX1|<part>|<parts>|<base64 of deflated JSON, sliced>"
// Compressed to about a quarter of the JSON, split into clipboard-sized parts when large.

import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";

export const PART_SIZE = 60_000;
const PREFIX = "MMX1|";
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function b64encode(bytes: Uint8Array) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
        const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
        out += ABC[a >> 2] + ABC[((a & 3) << 4) | ((b ?? 0) >> 4)]
            + (b === undefined ? "=" : ABC[((b & 15) << 2) | ((c ?? 0) >> 6)])
            + (c === undefined ? "=" : ABC[c & 63]);
    }
    return out;
}

function b64decode(s: string) {
    const clean = s.replace(/[^A-Za-z0-9+/]/g, "");
    const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
    let o = 0;
    for (let i = 0; i < clean.length; i += 4) {
        const n = (ABC.indexOf(clean[i]) << 18) | (ABC.indexOf(clean[i + 1]) << 12)
            | ((ABC.indexOf(clean[i + 2]) & 63) << 6) | (ABC.indexOf(clean[i + 3]) & 63);
        out[o++] = n >> 16;
        if (i + 2 < clean.length) out[o++] = (n >> 8) & 255;
        if (i + 3 < clean.length) out[o++] = n & 255;
    }
    return out.subarray(0, o);
}

/** JSON export -> one or more clipboard-sized parts. */
export function pack(json: string): string[] {
    const data = b64encode(deflateSync(strToU8(json), { level: 9 }));
    const n = Math.max(1, Math.ceil(data.length / PART_SIZE));
    return Array.from({ length: n }, (_, i) => `${PREFIX}${i + 1}|${n}|${data.slice(i * PART_SIZE, (i + 1) * PART_SIZE)}`);
}

export interface Part { i: number; n: number; data: string; }

/** Every part found in a piece of text (a single copied part, or several pasted together). */
export function findParts(text: string): Part[] {
    const out: Part[] = [];
    // data runs up to the next part's "MMX1|" (its letters are base64 too, so stop there explicitly)
    const re = /MMX1\|(\d+)\|(\d+)\|((?:(?!MMX1\|)[A-Za-z0-9+/=\s])+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) out.push({ i: +m[1], n: +m[2], data: m[3].replace(/\s+/g, "") });
    return out;
}

/** Parts (all of them) -> the JSON export. */
export function unpack(parts: Part[]): string {
    const sorted = [...parts].sort((a, b) => a.i - b.i);
    return strFromU8(inflateSync(b64decode(sorted.map(p => p.data).join(""))));
}

export const isPacked = (text: string) => text.includes(PREFIX);
