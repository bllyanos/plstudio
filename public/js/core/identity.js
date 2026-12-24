/**
 * A language's own color. Unless somebody picked one, it is computed from its design:
 * the same decisions always give the same color, so saved languages can be told apart
 * at a glance.
 */
const HUE = {
  paradigm: { multi: 160, imperative: 205, oop: 235, functional: 345 },
  memory: { ownership: -115, arc: 25, manual: -25 },
  typing: { gradual: -75, dynamic: 15 },
  execution: { vm: 15, interpreted: 15, transpiled: -10 },
};

/** Hue to chroma: how much color each hue can carry on a screen. */
const CHROMA = [[0, 0.17], [15, 0.18], [45, 0.17], [95, 0.18], [140, 0.19], [165, 0.15], [195, 0.125], [250, 0.135], [290, 0.14], [345, 0.15], [360, 0.17]];

/** Hue and chroma of a color like #64906c. How light it is depends on the theme. */
function tintOfHex(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { h: Math.round((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, c: Math.max(0.001, Number(Math.hypot(x, y).toFixed(3))) };
}

/** @returns {{h: number, c: number}} OKLCH hue and chroma */
export function tintOf(cfg) {
  if (cfg.color) return tintOfHex(cfg.color);
  const h = (Object.entries(HUE).reduce((sum, [key, table]) => sum + (table[cfg[key]] ?? 0), 0) + 360) % 360;
  const i = CHROMA.findIndex(([at]) => at > h);
  const [[from, low], [to, high]] = [CHROMA[i - 1], CHROMA[i]];
  return { h, c: Number((low + ((high - low) * (h - from)) / (to - from)).toFixed(3)) };
}
