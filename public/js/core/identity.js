/**
 * A language's own color, computed from its design. The same decisions always
 * give the same color, so saved languages can be told apart at a glance.
 */
const HUE = {
  paradigm: { multi: 160, imperative: 205, oop: 235, functional: 345 },
  memory: { ownership: -115, arc: 25, manual: -25 },
  typing: { gradual: -75, dynamic: 15 },
  execution: { vm: 15, interpreted: 15, transpiled: -10 },
};

/** Hue to chroma: how much color each hue can carry on a screen. */
const CHROMA = [[0, 0.17], [15, 0.18], [45, 0.17], [95, 0.18], [140, 0.19], [165, 0.15], [195, 0.125], [250, 0.135], [290, 0.14], [345, 0.15], [360, 0.17]];

/** @returns {{h: number, c: number}} OKLCH hue and chroma */
export function tintOf(cfg) {
  const h = (Object.entries(HUE).reduce((sum, [key, table]) => sum + (table[cfg[key]] ?? 0), 0) + 360) % 360;
  const i = CHROMA.findIndex(([at]) => at > h);
  const [[from, low], [to, high]] = [CHROMA[i - 1], CHROMA[i]];
  return { h, c: Number((low + ((high - low) * (h - from)) / (to - from)).toFixed(3)) };
}
