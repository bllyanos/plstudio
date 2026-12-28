import { PLError } from '../errors.js';
import { Decimal, Float, Sized, decimalMath, float, format, isInt, plainNumber, smallest } from '../values.js';

/** Rounding, powers, angles and bits. A whole number is worked on as a BigInt wherever its size matters. */

const POWER = 10_000;

/** The digits of a number as they are printed, but never with an exponent. Null for `nan` and `inf`. */
function digitsOf(v) {
  if (v instanceof Decimal) return v;
  if (!(v instanceof Float)) return new Decimal(BigInt(plainNumber(v)), 0);
  if (!Number.isFinite(v.v)) return null;
  const [, minus, whole, part = '', exponent = '0'] = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(v.v));
  const n = BigInt(minus + whole + part), scale = part.length - Number(exponent);
  return scale < 0 ? new Decimal(n * 10n ** BigInt(-scale), 0) : new Decimal(n, scale);
}
const floorOf = ({ n, scale }) => { const by = 10n ** BigInt(scale), whole = n / by; return n % by < 0n ? whole - 1n : whole; };
/** With exactly so many digits after the point. Halves go up. */
function roundTo(d, digits) {
  if (d.scale <= digits) return new Decimal(d.n * 10n ** BigInt(digits - d.scale), digits);
  const less = d.scale - digits;
  return new Decimal(floorOf(new Decimal(d.n + 5n * 10n ** BigInt(less - 1), less)), digits);
}
function decimals(n, loc) {
  if (n < 0 || n > 1000) throw new PLError(`a number can be rounded to 0 up to 1000 decimals, and not to ${n}`, loc);
  return Number(n);
}
/** Down to a whole number, or up with the sign turned around twice. */
const beside = (sign) => (rt, [v], loc) => {
  if (!(v instanceof Float || v instanceof Decimal)) return plainNumber(v);
  if (v instanceof Float && !Number.isFinite(v.v)) throw new PLError(`${format(v)} does not fit in an Int, which has 64 bits`, loc);
  const { n, scale } = digitsOf(v);
  return rt.fit(BigInt(sign) * floorOf(new Decimal(BigInt(sign) * n, scale)), loc);
};

const like = (rt, v, n, loc) => (v instanceof Sized ? rt.sized(v.type, n, loc) : rt.fit(n, loc));
function pow(rt, [a, b], loc) {
  if (a instanceof Float || b instanceof Float) return float(Number(plainNumber(a)) ** Number(plainNumber(b)));
  const times = BigInt(plainNumber(b)), size = times < 0n ? -times : times;
  if (a instanceof Decimal) {
    if (times < 0n && a.n === 0n) throw new PLError('division by zero', loc);
    const long = String(a.n < 0n ? -a.n : a.n).length;
    const tooMany = a.scale * Number(size) > POWER || (long > 1 && (long - 1) * Number(size) > POWER) || (long === 1 && Math.log10(Number(a.n < 0n ? -a.n : a.n) || 1) * Number(size) > POWER);
    if (tooMany) throw new PLError(`this power has more than ${POWER} digits`, loc);
    const small = a.n * a.n <= 1n; // stays so small, however large the exponent is
    const n = new Decimal(a.n ** (small ? (size === 0n ? 0n : 2n - (size % 2n)) : size), a.scale * Number(size));
    return times < 0n ? decimalMath('/', new Decimal(1n, 0), n) : n;
  }
  if (times < 0n) throw new PLError('a negative power of an integer is no integer: use a Float or a Decimal', loc);
  const n = BigInt(plainNumber(a));
  if (n * n <= 1n) return like(rt, a, times === 0n ? 1n : n === -1n && times % 2n === 0n ? 1n : n, loc);
  return like(rt, a, n ** (times > 200n ? 200n : times), loc);
}

/** What goes beyond the width of a number is lost. */
function kept(v, n) {
  if (!(v instanceof Sized)) return smallest(BigInt.asIntN(64, n));
  const bits = Number(v.type.slice(1));
  return new Sized(v.type, smallest((v.type[0] === 'U' ? BigInt.asUintN : BigInt.asIntN)(bits, n)));
}
const big = (v) => BigInt(plainNumber(v));
const bits = (f) => (rt, [a, b]) => kept(a, f(big(a), b === undefined ? 0n : big(b)));
function by(n, loc) {
  if (n < 0n) throw new PLError(`bits cannot be shifted by ${n}: use the other direction`, loc);
  return n > 64n ? 64n : n;
}
const real = (f) => (rt, all) => float(f(...all.map((v) => Number(plainNumber(v)))));

export const MATH = {
  'math.round/2': (rt, [v, n], loc) => {
    const digits = decimals(n, loc), d = v instanceof Float || v instanceof Decimal ? digitsOf(v) : null;
    return !d ? v : v instanceof Decimal ? roundTo(d, digits) : float(Number(format(roundTo(d, digits))));
  },
  'math.format/2': (rt, [v, n], loc) => { const digits = decimals(n, loc), d = digitsOf(v); return d ? format(roundTo(d, digits)) : format(v); },
  'math.floor': beside(1),
  'math.ceil': beside(-1),
  'math.pow': pow,
  ...Object.fromEntries(['exp', 'log', 'log2', 'log10', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2'].map((name) => [`math.${name}`, real(Math[name])])),
  'math.bit_and': bits((a, b) => a & b),
  'math.bit_or': bits((a, b) => a | b),
  'math.bit_xor': bits((a, b) => a ^ b),
  'math.bit_not': bits((a) => ~a),
  'math.shift_left': (rt, [a, n], loc) => kept(a, big(a) << by(big(n), loc)),
  'math.shift_right': (rt, [a, n], loc) => kept(a, big(a) >> by(big(n), loc)),
  'math.bit_count': (rt, [a]) => BigInt.asUintN(a instanceof Sized ? Number(a.type.slice(1)) : 64, big(a)).toString(2).replaceAll('0', '').length,
};
