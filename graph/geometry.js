// Row geometry, shared by drawing and by hit-testing a press (rows can't own handlers).
export const LANE_W = 14, GAP = 6, MONO = 0.6, LABEL_TEXT = 10, LABEL_PAD = 12;

export const labelText = (ref) => ref.head && ref.kind === "local" ? `● ${ref.name}` : ref.name;
// CJK and emoji take two monospace columns; counting them as one put every later label in the wrong place.
const WIDE = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/u;
export const columns = (s) => { let n = 0; for (const ch of s) n += WIDE.test(ch) ? 2 : 1; return n; };
export const labelWidth = (ref) => LABEL_PAD + columns(labelText(ref)) * LABEL_TEXT * MONO;
