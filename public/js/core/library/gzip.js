/**
 * gzip in both directions, for the browser and Node alike. What is packed here gets less small than elsewhere:
 * it has one table of codes for everything, and only looks at the last place where three bytes stood before.
 */

const HEAD = [0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff];
const LEAST = 3, MOST = 258, FAR = 32_768, END = 256;
export const BROKEN = 'this is no gzip, or a part of it is broken', SHORT = 'the end of the gzip is missing';

/** Lengths and distances come in groups: where each begins, and how many bits say where in it. */
const groups = (bits, first) => { let at = first; return bits.map((b) => { const from = at; at += 1 << b; return [from, b]; }); };
const LENGTHS = [...groups([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5], LEAST), [MOST, 0]];
const DISTANCES = groups([0, 0, 0, 0, ...Array.from({ length: 26 }, (_, i) => 1 + (i >> 1))], 1);
const groupOf = (all, n) => all.findLastIndex(([from]) => from <= n);

const TABLE = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0; });
/** The sum that says whether all of it is right, going on from the one of what came before. */
export function crc(data, before = 0) {
  let sum = ~before;
  for (const b of data) sum = TABLE[(sum ^ b) & 255] ^ (sum >>> 8);
  return ~sum >>> 0;
}
const inFour = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];

// ---- packing

class Bits {
  constructor() { Object.assign(this, { out: [], held: 0, count: 0 }); }
  put(n, count) { for (let i = 0; i < count; i++) this.bit((n >> i) & 1); }
  /** Codes begin with their highest bit. */
  code(n, count) { for (let i = count - 1; i >= 0; i--) this.bit((n >> i) & 1); }
  bit(b) { this.held |= b << this.count; if (++this.count === 8) this.align(); }
  align() { if (this.count) this.out.push(this.held); this.held = this.count = 0; }
  symbol(s) {
    if (s < 144) this.code(0x30 + s, 8);
    else if (s < 256) this.code(0x190 + s - 144, 9);
    else if (s < 280) this.code(s - 256, 7);
    else this.code(0xc0 + s - 280, 8);
  }
}

function squeeze(to, data, isLast) {
  to.put(isLast ? 1 : 0, 1);
  to.put(1, 2);
  const seen = new Map();
  for (let at = 0; at < data.length;) {
    const key = at + 2 < data.length ? data[at] | (data[at + 1] << 8) | (data[at + 2] << 16) : null, before = key === null ? undefined : seen.get(key);
    let n = 0;
    if (before !== undefined && at - before <= FAR) while (n < MOST && at + n < data.length && data[before + n] === data[at + n]) n++;
    if (key !== null) seen.set(key, at);
    if (!n) { to.symbol(data[at++]); continue; }
    const long = groupOf(LENGTHS, n), far = groupOf(DISTANCES, at - before);
    to.symbol(257 + long);
    to.put(n - LENGTHS[long][0], LENGTHS[long][1]);
    to.code(far, 5);
    to.put(at - before - DISTANCES[far][0], DISTANCES[far][1]);
    at += n;
  }
  to.symbol(END);
}
/** All of it at once. */
export function pack(data) {
  const to = new Bits();
  squeeze(to, data, true);
  to.align();
  return HEAD.concat(to.out, inFour(crc(data)), inFour(data.length));
}
/** Without the head and the sum. */
export function deflate(data) {
  const to = new Bits();
  squeeze(to, data, true);
  to.align();
  return to.out;
}
/** The next piece, and what has to be known for the one after it: the sum and the size so far. Whoever gets it can read all of it at once. */
export function packMore(known, data, isLast) {
  const before = (at) => (known.length ? known[at] + known[at + 1] * 256 + known[at + 2] * 65_536 + known[at + 3] * 16_777_216 : 0);
  const to = new Bits(), now = [...inFour(crc(data, before(0))), ...inFour((before(4) + data.length) >>> 0)];
  if (isLast || data.length) squeeze(to, data, isLast);
  // An empty block without codes ends with a whole byte.
  if (!isLast && data.length) { to.put(0, 3); to.align(); to.out.push(0, 0, 255, 255); }
  to.align();
  return [now, [...(known.length ? [] : HEAD), ...to.out, ...(isLast ? now : [])]];
}

// ---- unpacking

/** The bits ended before the step was done, or they make no sense. */
class Stop extends Error {}
const wrong = () => { throw new Stop(BROKEN); };

/** What each code of this many bits stands for. Every code has to be there, unless there is only one. */
function codesOf(lengths) {
  const codes = new Map(), used = lengths.filter(Boolean);
  let code = 0, left = 1;
  for (let n = 1; n < 16; n++) {
    code <<= 1;
    left *= 2;
    for (const [s, l] of lengths.entries()) if (l === n) { codes.set((1 << n) | code++, s); left--; }
    if (left < 0) wrong();
  }
  if (left > 0 && used.some((n) => n > 1)) wrong();
  return codes;
}
const FIXED = [codesOf(Array.from({ length: 288 }, (_, s) => (s < 144 ? 8 : s < 256 ? 9 : s < 280 ? 7 : 8))), codesOf(Array(32).fill(5))];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** Reads a gzip while it comes. A step that has not all of its bits yet is done again when there are more. */
export class Unpacker {
  constructor() { Object.assign(this, { data: [], bit: 0, out: [], given: 0, stage: 'head', begins: 0, isLast: false, codes: null, left: 0 }); }

  add(more) { for (const b of more) this.data.push(b); }
  /** Whether nothing is missing, after at least one whole gzip. */
  get isDone() { return this.stage === 'head' && this.begins > 0 && this.bit === this.data.length * 8; }
  get isNew() { return !this.data.length; }

  /** Goes on as far as it can, or until there is more than `most`. Gives what is new. */
  next(most = Infinity) {
    while (this.out.length <= most) {
      const { bit } = this;
      if (this.stage === 'head' && bit === this.data.length * 8) break;
      try { this.step(); } catch (e) {
        if (!(e instanceof Stop) || e.message !== SHORT) throw e;
        this.bit = bit;
        break;
      }
    }
    const { given } = this;
    this.given = this.out.length;
    return this.out.slice(given);
  }

  take(count) {
    if (this.bit + count > this.data.length * 8) throw new Stop(SHORT);
    let n = 0;
    for (let i = 0; i < count; i++, this.bit++) n += ((this.data[this.bit >> 3] >> (this.bit & 7)) & 1) * 2 ** i;
    return n;
  }
  symbol(codes) {
    for (let code = 1, n = 0; n < 15; n++) { code = (code << 1) | this.take(1); const s = codes.get(code); if (s !== undefined) return s; }
    return wrong();
  }
  /** Up to the next whole byte. */
  align() { this.bit = Math.ceil(this.bit / 8) * 8; }

  step() {
    switch (this.stage) {
      case 'head': return this.head();
      case 'block': return this.block();
      case 'plain': {
        const count = Math.min(this.left, this.data.length - this.bit / 8);
        if (!count && this.left) throw new Stop(SHORT);
        for (let i = 0; i < count; i++) this.out.push(this.data[this.bit / 8 + i]);
        this.bit += count * 8;
        this.left -= count;
        if (!this.left) this.stage = this.isLast ? 'end' : 'block';
        return null;
      }
      case 'codes': return this.code();
      default: {
        this.align();
        const [sum, size] = [this.take(32), this.take(32)], own = this.out.slice(this.begins - 1);
        if (sum !== crc(own) || size !== own.length % 2 ** 32) wrong();
        this.stage = 'head';
        return null;
      }
    }
  }

  head() {
    // What cannot become one is broken, however little of it there is.
    for (const b of [0x1f, 0x8b, 8]) if (this.take(8) !== b) wrong();
    const flags = this.take(8);
    if (flags & 0xe0) wrong();
    this.take(48);
    if (flags & 4) for (let n = this.take(16); n > 0; n--) this.take(8);
    for (const names of [8, 16]) if (flags & names) while (this.take(8));
    if (flags & 2) this.take(16);
    Object.assign(this, { stage: 'block', begins: this.out.length + 1 });
  }

  block() {
    const isLast = this.take(1) === 1, kind = this.take(2);
    if (kind === 3) wrong();
    if (kind === 0) {
      this.align();
      const [n, not] = [this.take(16), this.take(16)];
      if (n !== (~not & 0xffff)) wrong();
      Object.assign(this, { isLast, left: n, stage: n ? 'plain' : isLast ? 'end' : 'block' });
    } else Object.assign(this, { codes: kind === 1 ? FIXED : this.ownCodes(), isLast, stage: 'codes' });
  }

  ownCodes() {
    const [letters, places, count] = [this.take(5) + 257, this.take(5) + 1, this.take(4) + 4], lengths = Array(19).fill(0);
    if (letters > 286 || places > 30) wrong();
    for (const i of ORDER.slice(0, count)) lengths[i] = this.take(3);
    const codes = codesOf(lengths), all = [];
    while (all.length < letters + places) {
      const s = this.symbol(codes);
      if (s < 16) all.push(s);
      else if (s === 16) { if (!all.length) wrong(); const last = all.at(-1); for (let n = this.take(2) + 3; n > 0; n--) all.push(last); } else for (let n = s === 17 ? this.take(3) + 3 : this.take(7) + 11; n > 0; n--) all.push(0);
    }
    if (all.length > letters + places || !all[END]) wrong();
    return [codesOf(all.slice(0, letters)), codesOf(all.slice(letters))];
  }

  code() {
    const s = this.symbol(this.codes[0]);
    if (s < END) { this.out.push(s); return; }
    if (s === END) { this.stage = this.isLast ? 'end' : 'block'; return; }
    const [from, bits] = LENGTHS[s - 257] ?? wrong(), n = from + this.take(bits);
    const [near, more] = DISTANCES[this.symbol(this.codes[1])] ?? wrong(), back = near + this.take(more);
    if (back > this.out.length - this.begins + 1) wrong();
    for (let i = 0; i < n; i++) this.out.push(this.out[this.out.length - back]);
  }
}

/** Everything in there, or a text that says why not. */
export function unpack(data, most) {
  const from = new Unpacker();
  from.add(data);
  try { from.next(most); } catch (e) { if (e instanceof Stop) return e.message; throw e; }
  if (from.out.length > most) return `there are more than ${most} bytes in this gzip`;
  return from.isDone ? from.out : SHORT;
}
/** The other direction of `deflate`. What follows the end is not read. */
export function inflate(data, most) {
  const from = new Unpacker();
  from.add(data);
  from.stage = 'block';
  from.begins = 1;
  try {
    while (from.stage !== 'end' && from.out.length <= most) from.step();
  } catch (e) {
    if (e instanceof Stop) return e.message === SHORT ? 'the end of the compressed data is missing' : 'this data is not compressed with DEFLATE, or a part of it is broken';
    throw e;
  }
  return from.out.length > most ? `there are more than ${most} bytes in this data` : from.out;
}
/** Whether a mistake comes from here. */
export const isBroken = (e) => e instanceof Stop;
