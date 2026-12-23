import { h } from './dom.js';
import { tintOf } from '../core/identity.js';

const vars = ({ h: hue, c }) => ({ '--h': hue, '--c': c });

/** A dot in a language's own color, for lists. */
export const swatch = (cfg) => h('span.swatch.tinted', { 'aria-hidden': 'true', vars: vars(tintOf(cfg)) });

/** Repaints the studio in a language's color, turning the hue the short way round. */
export function paintStudio(cfg) {
  const root = document.documentElement;
  const tint = tintOf(cfg);
  const now = Number(root.style.getPropertyValue('--h')) || tint.h;
  const turn = ((((tint.h - now) % 360) + 540) % 360) - 180;
  for (const [k, v] of Object.entries(vars({ ...tint, h: now + turn }))) root.style.setProperty(k, v);
  try { localStorage.setItem('plstudio.tint', `${tint.h} ${tint.c}`); } catch { /* storage blocked */ }
}
