import { PLError } from '../errors.js';
import { Bytes, NONE, float, parseDecimal, variant } from '../values.js';
import { WIDTHS } from './widths.js';
import { deflate, inflate, pack, unpack } from './gzip.js';

/** Texts, parts of lists, and bytes in less room. A character is a code point, and positions count those. */

const some = (x) => (x === null ? NONE : variant('Some', x));
const [START, END] = [/^[\s\x85]+/u, /[\s\x85]+$/u];
const within = (list, from, to) => list.slice(Math.max(0, Number(from)), Math.max(0, Number(to)));

function repeated(rt, text, times, loc) {
  const count = Math.max(0, Number(times)), size = text.length * count;
  if (size > 2 ** 32) throw new PLError('this text would be longer than 4 GB', loc);
  rt.costs(size);
  return text.repeat(count);
}
/** What a text lacks to be so many characters wide. */
function padding(rt, text, width, by, loc) {
  const lacks = Number(width) - [...text].length, each = [...by];
  return lacks <= 0 || !each.length ? '' : repeated(rt, by, Math.floor(lacks / each.length), loc) + each.slice(0, lacks % each.length).join('');
}

const isColour = (c) => c >= 0x1f3fb && c <= 0x1f3ff;
function widthOf(c) {
  let [low, high] = [0, WIDTHS.length - 1];
  while (low <= high) { const at = (low + high) >> 1, [first, last, width] = WIDTHS[at]; if (c < first) high = at - 1; else if (c > last) low = at + 1; else return width; }
  return c < 32 || c === 127 ? 0 : 1;
}
/** How many columns a text takes in a terminal, and the longest start of it that fits into `most`. */
function columns(text, most = Infinity) {
  let [count, last, isJoined, at, end] = [0, 0, false, 0, 0];
  for (const sign of text) {
    const c = sign.codePointAt(0), own = widthOf(c);
    // A family is several people in one, and a hand has a colour of its own.
    const asEmoji = c === 0xfe0f, belongs = asEmoji || own === 0 || (last === 2 && ((isJoined && own === 2) || isColour(c)));
    const width = asEmoji ? Number(last === 1) : belongs ? 0 : own;
    if (!belongs) end = at;
    if (count + width > most) return [count, text.slice(0, end)];
    count += width;
    last = belongs ? last + width : width;
    isJoined = c === 0x200d;
    at += sign.length;
  }
  return [count, text];
}

export const TEXTS = {
  'strings.width': (rt, [text]) => columns(text)[0],
  'strings.take_width': (rt, [text, width]) => columns(text, Math.max(0, Number(width)))[1],
  'strings.normalize': (rt, [text]) => text.normalize('NFC'),
  'strings.ends_with': (rt, [text, part]) => text.endsWith(part),
  'strings.find': (rt, [text, part]) => { const at = text.indexOf(part); return some(at === -1 ? null : [...text.slice(0, at)].length); },
  'strings.slice': (rt, [text, from, to]) => within([...text], from, to).join(''),
  'strings.lines': (rt, [text]) => { const all = text.split(/\r?\n/); if (all.at(-1) === '') all.pop(); return all; },
  'strings.trim_start': (rt, [text]) => text.replace(START, ''),
  'strings.trim_end': (rt, [text]) => text.replace(END, ''),
  'strings.pad_start': (rt, [text, width, by], loc) => padding(rt, text, width, by, loc) + text,
  'strings.pad_end': (rt, [text, width, by], loc) => text + padding(rt, text, width, by, loc),
  'strings.repeat': (rt, [text, times], loc) => repeated(rt, text, times, loc),
  // One that does not fit is none, and no crash.
  'strings.parse_int': (rt, [text]) => { const s = text.trim(), n = /^[+-]?\d+$/.test(s) ? BigInt(s) : null; return some(n === null || n !== BigInt.asIntN(64, n) ? null : rt.fit(n)); },
  'strings.parse_int/2': (rt, [text, base], loc) => {
    if (base < 2 || base > 36) throw new PLError(`a base goes from 2 to 36, and not to ${base}`, loc);
    const [, sign, digits] = /^([+-]?)([\da-z]+)$/i.exec(text.trim()) ?? [], all = [...digits ?? ''].map((d) => parseInt(d, 36));
    if (!all.length || all.some((d) => d >= base)) return NONE;
    const size = all.reduce((sum, d) => sum * BigInt(base) + BigInt(d), 0n), n = sign === '-' ? -size : size;
    return some(n !== BigInt.asIntN(64, n) ? null : rt.fit(n));
  },
  'strings.words': (rt, [text]) => text.split(/[\s\x85]+/u).filter(Boolean),
  'strings.code_points': (rt, [text]) => [...text].map((c) => c.codePointAt(0)),
  'strings.from_code_points': (rt, [numbers]) => some(numbers.every((n) => n >= 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)) ? numbers.map((n) => String.fromCodePoint(Number(n))).join('') : null),
  'strings.find_last': (rt, [text, part]) => { const at = text.lastIndexOf(part); return some(at === -1 ? null : [...text.slice(0, at)].length); },
  'strings.parse_float': (rt, [text]) => { const s = text.trim(), n = /^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s) ? Number(s) : NaN; return some(Number.isFinite(n) ? float(n) : null); },
  'strings.parse_decimal': (rt, [text]) => some(parseDecimal(text)),
  'lists.put': (rt, [list, at, item], loc) => {
    if (at < 0 || at >= list.length) throw new PLError(`index ${at} is out of bounds, the length is ${list.length}`, loc);
    rt.costs(list.length);
    return list.with(Number(at), item);
  },
  'lists.slice': (rt, [list, from, to]) => within(list, from, to),
  'bytes.find_last': (rt, [{ data }, { data: part }]) => { for (let i = data.length - part.length; i >= 0; i--) if (part.every((b, k) => data[i + k] === b)) return some(i); return NONE; },
  'bytes.gzip': (rt, [data]) => { rt.costs(data.data.length * 8); return new Bytes(pack(data.data)); },
  'bytes.deflate': (rt, [data]) => { rt.costs(data.data.length * 8); return new Bytes(deflate(data.data)); },
  'bytes.inflate': (rt, [data, most]) => { rt.costs(data.data.length * 8); const all = inflate(data.data, Math.max(0, Number(most))); return typeof all === 'string' ? variant('Err', all) : variant('Ok', new Bytes(all)); },
  'bytes.gunzip': (rt, [data, most]) => { rt.costs(data.data.length * 8); const all = unpack(data.data, Math.max(0, Number(most))); return typeof all === 'string' ? variant('Err', all) : variant('Ok', new Bytes(all)); },
};
