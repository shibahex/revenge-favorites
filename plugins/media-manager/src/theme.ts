// Fixed dark colors for our own screens. Discord's theme tokens only resolve inside its own
// themed screens; in the popup we open they came out as light-theme colors (black text on a
// dark background), so plain colors are used instead.

export const C = {
    bg: "#1e1f22",
    surface: "#2b2d31",
    surfaceHi: "#35373c",
    header: "#f2f3f5",
    text: "#dbdee1",
    muted: "#949ba4",
    brand: "#5865f2",
    green: "#23a55a"
};
