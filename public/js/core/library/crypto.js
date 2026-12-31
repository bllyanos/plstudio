import { PLError } from '../errors.js';
import { Bytes, variant } from '../values.js';
import { fromBase64, toBase64 } from '../formats.js';

/**
 * Hashes, signatures and secrets. What the browser has for this can only be waited for, and a program
 * here never waits for anything real, so they stand here. They are right, but not made for keeping real
 * secrets: how long they take can say something about them.
 */

const MOST_ROUNDS = 1_000_000;
const utf8 = (s) => [...new TextEncoder().encode(s)];
const random = (n) => [...crypto.getRandomValues(new Uint8Array(n))];
const same = (a, b) => a.length === b.length && a.reduce((all, x, i) => all | (x ^ b[i]), 0) === 0;

/** The first bits of the roots of the first primes, which is where the numbers in SHA-2 come from. */
function roots(count, power) {
  const out = [];
  for (let n = 2; out.length < count; n++) {
    if (out.some((_, i) => primes[i] && n % primes[i] === 0)) continue;
    primes[out.length] = n;
    // The largest x with x^power <= n * 2^(64 * power), of which the part after the point counts.
    const target = BigInt(n) << BigInt(64 * power);
    let x = 0n;
    for (let bit = 1n << 70n; bit; bit >>= 1n) if ((x + bit) ** BigInt(power) <= target) x += bit;
    out.push(BigInt.asUintN(64, x));
  }
  return out;
}
const primes = [];
let K512 = null, H512, K256, H256;
/** Worked out when somebody needs them for the first time. */
function prepare() {
  if (K512) return;
  K512 = roots(80, 3);
  H512 = roots(8, 2);
  K256 = Int32Array.from(K512.slice(0, 64), (x) => Number(x >> 32n));
  H256 = Int32Array.from(H512, (x) => Number(x >> 32n));
}
/** Fills up the last block, and says at the end how long the data is. */
const padded = (data, block, size) => { const zeros = (2 * block - 1 - size - (data.length % block)) % block; const bits = BigInt(data.length) * 8n; return [...data, 128, ...Array(zeros).fill(0), ...Array.from({ length: size }, (_, i) => Number((bits >> BigInt((size - 1 - i) * 8)) & 255n))]; };

const w32 = new Int32Array(64);
const turn = (x, n) => (x >>> n) | (x << (32 - n));
function block256(h, d, at) {
  for (let i = 0; i < 16; i++) w32[i] = (d[at + i * 4] << 24) | (d[at + i * 4 + 1] << 16) | (d[at + i * 4 + 2] << 8) | d[at + i * 4 + 3];
  for (let i = 16; i < 64; i++) { const a = w32[i - 15], b = w32[i - 2]; w32[i] = w32[i - 16] + w32[i - 7] + (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) + (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10)); }
  let [a, b, c, e4, e, f, g, k] = h;
  for (let i = 0; i < 64; i++) {
    const one = (k + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w32[i]) | 0;
    const two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    k = g; g = f; f = e; e = (e4 + one) | 0; e4 = c; c = b; b = a; a = (one + two) | 0;
  }
  [a, b, c, e4, e, f, g, k].forEach((x, i) => { h[i] += x; });
}
export function sha256(data) {
  prepare();
  const h = Int32Array.from(H256), all = padded(data, 64, 8);
  for (let at = 0; at < all.length; at += 64) block256(h, all, at);
  return [...h].flatMap((x) => [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
}
export function sha512(data) {
  prepare();
  const cut = (x) => BigInt.asUintN(64, x), rot = (x, n) => (x >> n) | cut(x << (64n - n));
  const h = [...H512], all = padded(data, 128, 16), w = [];
  for (let at = 0; at < all.length; at += 128) {
    for (let i = 0; i < 16; i++) { w[i] = 0n; for (let j = 0; j < 8; j++) w[i] = (w[i] << 8n) | BigInt(all[at + i * 8 + j]); }
    for (let i = 16; i < 80; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = cut(w[i - 16] + w[i - 7] + (rot(a, 1n) ^ rot(a, 8n) ^ (a >> 7n)) + (rot(b, 19n) ^ rot(b, 61n) ^ (b >> 6n))); }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 80; i++) {
      const one = k + (rot(e, 14n) ^ rot(e, 18n) ^ rot(e, 41n)) + ((e & f) ^ (cut(~e) & g)) + K512[i] + w[i];
      const two = (rot(a, 28n) ^ rot(a, 34n) ^ rot(a, 39n)) + ((a & b) ^ (a & c) ^ (b & c));
      k = g; g = f; f = e; e = cut(d + one); d = c; c = b; b = a; a = cut(one + two);
    }
    [a, b, c, d, e, f, g, k].forEach((x, i) => { h[i] = cut(h[i] + x); });
  }
  return h.flatMap((x) => Array.from({ length: 8 }, (_, i) => Number((x >> BigInt(56 - i * 8)) & 255n)));
}
export function hmac(key, data) {
  const k = key.length > 64 ? sha256(key) : [...key];
  while (k.length < 64) k.push(0);
  return sha256([...k.map((b) => b ^ 0x5c), ...sha256([...k.map((b) => b ^ 0x36), ...data])]);
}
/** PBKDF2 with SHA-256. The two halves of the key are taken in once, as it goes round so often. */
export function pbkdf2(password, salt, rounds, length = 32) {
  prepare();
  const k = password.length > 64 ? sha256(password) : [...password];
  while (k.length < 64) k.push(0);
  const start = (by) => { const h = Int32Array.from(H256); block256(h, k.map((b) => b ^ by), 0); return h; };
  const [inner, outer] = [start(0x36), start(0x5c)];
  const block = new Uint8Array(64);
  block[32] = 128; block[62] = 3; // 96 bytes are 768 bits
  const again = (h, from) => { for (let i = 0; i < 8; i++) { block[i * 4] = from[i] >>> 24; block[i * 4 + 1] = from[i] >>> 16; block[i * 4 + 2] = from[i] >>> 8; block[i * 4 + 3] = from[i]; } const out = Int32Array.from(h); block256(out, block, 0); return out; };
  const out = [];
  for (let i = 1; out.length < length; i++) {
    const first = hmac(password, [...salt, i >>> 24, (i >>> 16) & 255, (i >>> 8) & 255, i & 255]);
    let u = Int32Array.from({ length: 8 }, (_, j) => (first[j * 4] << 24) | (first[j * 4 + 1] << 16) | (first[j * 4 + 2] << 8) | first[j * 4 + 3]);
    const sum = Int32Array.from(u);
    for (let r = 1; r < rounds; r++) { u = again(outer, again(inner, u)); for (let j = 0; j < 8; j++) sum[j] ^= u[j]; }
    out.push(...[...sum].flatMap((x) => [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]));
  }
  return out.slice(0, length);
}

// ---- Ed25519, as RFC 8032 has it

const P = 2n ** 255n - 19n, L = 2n ** 252n + 27742317777372353535851937790883648493n;
const mod = (x, m = P) => { const r = x % m; return r < 0n ? r + m : r; };
const power = (x, n) => { let out = 1n; for (x = mod(x); n; n >>= 1n, x = mod(x * x)) if (n & 1n) out = mod(out * x); return out; };
const inverse = (x) => power(x, P - 2n);
const D = mod(-121665n * inverse(121666n)), I = power(2n, (P - 1n) / 4n);
const number = (bytes) => bytes.reduceRight((n, b) => (n << 8n) | BigInt(b), 0n);
const inBytes = (n) => Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(i * 8)) & 255n));
const plus = ([x1, y1, z1, t1], [x2, y2, z2, t2]) => {
  const a = mod((y1 - x1) * (y2 - x2)), b = mod((y1 + x1) * (y2 + x2)), c = mod(2n * t1 * t2 * D), d = mod(2n * z1 * z2);
  const [e, f, g, h] = [b - a, d - c, d + c, b + a];
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
};
const times = (p, n) => { let out = [0n, 1n, 1n, 0n]; for (; n; n >>= 1n, p = plus(p, p)) if (n & 1n) out = plus(out, p); return out; };
const packed = ([x, y, z]) => { const i = inverse(z), at = mod(x * i); return inBytes(mod(y * i) | ((at & 1n) << 255n)); };
/** The point that stands in 32 bytes, or null if there is none. */
function point(bytes) {
  const all = number(bytes), sign = all >> 255n, y = all & (2n ** 255n - 1n);
  if (y >= P) return null;
  const u = mod(y * y - 1n), v = mod(D * y * y + 1n);
  let x = mod(u * power(v, 3n) * power(u * power(v, 7n), (P - 5n) / 8n));
  if (mod(v * x * x) !== u) x = mod(x * I);
  if (mod(v * x * x) !== u || (x === 0n && sign)) return null;
  if ((x & 1n) !== sign) x = P - x;
  return [x, y, 1n, mod(x * y)];
}
const BASE = point([0x58, ...Array(31).fill(0x66)]);
const secrets = (seed) => { const h = sha512(seed); const a = [...h.slice(0, 32)]; a[0] &= 248; a[31] = (a[31] & 127) | 64; return [number(a), h.slice(32)]; };
export const publicKey = (seed) => packed(times(BASE, secrets(seed)[0]));
export function sign(seed, data) {
  const [a, prefix] = secrets(seed), pub = publicKey(seed);
  const r = mod(number(sha512([...prefix, ...data])), L), start = packed(times(BASE, r));
  return [...start, ...inBytes(mod(r + mod(number(sha512([...start, ...pub, ...data])), L) * a, L))];
}
export function isSigned(pub, data, signature) {
  if (pub.length !== 32 || signature.length !== 64) return false;
  const [a, r, s] = [point(pub), point(signature.slice(0, 32)), number(signature.slice(32))];
  if (!a || !r || s >= L) return false;
  // A point of small order belongs to no secret key, and one signature would fit any data.
  const [x, y, z] = times(a, 8n);
  if (x === 0n && y === z) return false;
  const k = mod(number(sha512([...signature.slice(0, 32), ...pub, ...data])), L);
  return same(packed(times(BASE, s)), packed(plus(r, times(a, k))));
}

// ---- SHA-1, which only old protocols still ask for

export function sha1(data) {
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], all = padded(data, 64, 8), w = new Int32Array(80);
  const left = (x, n) => (x << n) | (x >>> (32 - n));
  for (let at = 0; at < all.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = (all[at + i * 4] << 24) | (all[at + i * 4 + 1] << 16) | (all[at + i * 4 + 2] << 8) | all[at + i * 4 + 3];
    for (let i = 16; i < 80; i++) w[i] = left(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      [a, b, c, d, e] = [(left(a, 5) + f + e + k + w[i]) | 0, a, left(b, 30), c, d];
    }
    [a, b, c, d, e].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
  }
  return h.flatMap((x) => [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
}
function hmacSha1(key, data) {
  const own = key.length > 64 ? sha1(key) : key, block = [...own, ...Array(64 - own.length).fill(0)];
  return sha1([...block.map((b) => b ^ 0x5c), ...sha1([...block.map((b) => b ^ 0x36), ...data])]);
}

// ---- RSA, as PKCS #1 has it, and ECDSA with the curve P-256, both with SHA-256

const large = (bytes) => bytes.reduce((n, b) => (n << 8n) | BigInt(b), 0n);
const inLarge = (n, length) => Array.from({ length }, (_, i) => Number((n >> BigInt((length - 1 - i) * 8)) & 255n));
const powerOf = (x, n, m) => { let out = 1n; for (x %= m; n; n >>= 1n, x = (x * x) % m) if (n & 1n) out = (out * x) % m; return out; };
/** The numbers in a list of DER, or null. */
function numbersIn(der) {
  const part = (at, kind) => {
    if (der[at] !== kind || der[at + 1] === undefined) return null;
    const first = der[at + 1], more = first > 128 ? first - 128 : 0, size = more ? Number(large(der.slice(at + 2, at + 2 + more))) : first, start = at + 2 + more;
    return start + size <= der.length ? [start, start + size] : null;
  };
  const all = part(0, 0x30), out = [];
  if (!all || all[1] !== der.length) return null;
  for (let at = all[0]; at < all[1];) { const one = part(at, 2); if (!one) return null; out.push(large(der.slice(...one))); at = one[1]; }
  return out;
}
const sizeOf = (n) => n.toString(2).length;
const IN_SHA256 = [0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20];
const inRsa = (data, length) => [0, 1, ...Array(length - 3 - IN_SHA256.length - 32).fill(255), 0, ...IN_SHA256, ...sha256(data)];
function rsaSign(key, data) {
  const all = numbersIn(key), bad = (why) => variant('Err', `this key cannot sign: ${why}`);
  if (!all || all.length !== 9 || all[4] * all[5] !== all[1]) return bad('it is damaged');
  const [, n, e, d] = all, length = Math.ceil(sizeOf(n) / 8);
  if (sizeOf(n) < 2048) return bad('it has fewer than 2048 bits');
  if (sizeOf(n) > 4096) return bad('it has more than 4096 bits');
  const wanted = large(inRsa(data, length)), s = powerOf(wanted, d, n);
  return powerOf(s, e, n) === wanted ? variant('Ok', bytes(inLarge(s, length))) : bad('it is damaged');
}
function rsaIsSigned(key, data, signature) {
  const [n, e] = numbersIn(key) ?? [];
  if (!e || sizeOf(n) < 2048 || sizeOf(n) > 8192 || e < 3n) return false;
  const length = Math.ceil(sizeOf(n) / 8), s = large(signature);
  return signature.length === length && s < n && same(inLarge(powerOf(s, e, n), length), inRsa(data, length));
}

const Q = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n; // the field of P-256, and how many points it has
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const CURVE = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const START = [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n];
const under = (x, m) => powerOf(mod(x, m), m - 2n, m);
/** Adds two points, where null is the one that changes nothing. */
function added(a, b) {
  if (!a || !b) return a ?? b;
  if (a[0] === b[0] && mod(a[1] + b[1], Q) === 0n) return null;
  const slope = a[0] === b[0] ? mod((3n * a[0] * a[0] - 3n) * under(2n * a[1], Q), Q) : mod((b[1] - a[1]) * under(b[0] - a[0], Q), Q);
  const x = mod(slope * slope - a[0] - b[0], Q);
  return [x, mod(slope * (a[0] - x) - a[1], Q)];
}
const often = (p, n) => { let out = null; for (; n; n >>= 1n, p = added(p, p)) if (n & 1n) out = added(out, p); return out; };
function curvePoint(data) {
  if (data.length !== 65 || data[0] !== 4) return null;
  const [x, y] = [large(data.slice(1, 33)), large(data.slice(33))];
  return x < Q && y < Q && mod(y * y - x * x * x + 3n * x - CURVE, Q) === 0n ? [x, y] : null;
}
function p256Sign(secret, pub, data) {
  const d = large(secret), own = curvePoint(pub), z = large(sha256(data));
  const real = secret.length === 32 && d > 0n && d < N && own ? often(START, d) : null;
  if (!real || real[0] !== own[0] || real[1] !== own[1]) return variant('Err', 'this key is damaged, or for another curve than P-256');
  for (;;) {
    const k = large(random(32));
    if (!k || k >= N) continue;
    const r = mod(often(START, k)[0], N), s = mod(under(k, N) * (z + r * d), N);
    if (r && s) return variant('Ok', bytes([...inLarge(r, 32), ...inLarge(s, 32)]));
  }
}
function p256IsSigned(pub, data, signature) {
  const own = curvePoint(pub), [r, s] = [large(signature.slice(0, 32)), large(signature.slice(32))];
  if (!own || signature.length !== 64 || !r || !s || r >= N || s >= N) return false;
  const i = under(s, N), at = added(often(START, mod(large(sha256(data)) * i, N)), often(own, mod(r * i, N)));
  return at !== null && mod(at[0], N) === r;
}

// ---- AES-256 with GCM

const twice = (x) => ((x << 1) ^ (x & 128 ? 0x11b : 0)) & 255;
const SBOX = (() => {
  const out = new Uint8Array(256).fill(0x63);
  for (let i = 0, p = 1, q = 1; i < 255; i++) {
    p ^= twice(p); // times 3, while q is divided by it
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 128) q ^= 9;
    const rot = (n) => ((q << n) | (q >> (8 - n))) & 255;
    out[p] = q ^ rot(1) ^ rot(2) ^ rot(3) ^ rot(4) ^ 0x63;
  }
  return out;
})();
function roundKeys(key) {
  const w = Array.from({ length: 8 }, (_, i) => key.slice(i * 4, i * 4 + 4));
  for (let i = 8, c = 1; i < 60; i++) {
    let t = [...w[i - 1]];
    if (i % 8 === 0) { t = [t[1], t[2], t[3], t[0]].map((b) => SBOX[b]); t[0] ^= c; c = twice(c); } else if (i % 8 === 4) t = t.map((b) => SBOX[b]);
    w.push(t.map((b, j) => b ^ w[i - 8][j]));
  }
  return w.flat();
}
function aes(keys, block) {
  let s = block.map((b, i) => b ^ keys[i]);
  for (let round = 1; round <= 14; round++) {
    s = s.map((_, i) => SBOX[s[(i + (i % 4) * 4) % 16]]);
    if (round < 14) s = s.map((_, i) => { const c = i - (i % 4), at = (n) => s[c + ((i + n) % 4)]; return twice(at(0)) ^ twice(at(1)) ^ at(1) ^ at(2) ^ at(3); });
    s = s.map((b, i) => b ^ keys[round * 16 + i]);
  }
  return s;
}
const big = (bytes) => bytes.reduce((n, b) => (n << 8n) | BigInt(b), 0n);
const REST = 0xe1n << 120n;
function gcm(key, nonce, data, isSealing) {
  const keys = roundKeys(key), h = big(aes(keys, Array(16).fill(0)));
  const stream = (n) => aes(keys, [...nonce, n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const out = [];
  for (let at = 0; at < data.length; at += 16) { const s = stream(at / 16 + 2); for (let i = 0; i < 16 && at + i < data.length; i++) out.push(data[at + i] ^ s[i]); }
  const sealed = isSealing ? out : data;
  let y = 0n;
  const mix = (block) => { let v = h, z = 0n; const x = y ^ block; for (let i = 127n; i >= 0n; i--) { if ((x >> i) & 1n) z ^= v; v = v & 1n ? (v >> 1n) ^ REST : v >> 1n; } y = z; };
  for (let at = 0; at < sealed.length; at += 16) mix(big([...sealed.slice(at, at + 16), ...Array(16).fill(0)].slice(0, 16)));
  mix(BigInt(sealed.length) * 8n);
  const first = stream(1), tag = Array.from({ length: 16 }, (_, i) => Number((y >> BigInt(120 - i * 8)) & 255n) ^ first[i]);
  return [out, tag];
}

// ---- passwords

const plain64 = (data) => toBase64(new Bytes(data)).replace(/=+$/, '');
const from64 = (s) => fromBase64(s + '='.repeat((4 - (s.length % 4)) % 4))?.data ?? null;
/** Argon2id fills 19 MB again and again, which nobody wants to wait for here. The hash looks the same, and only this run knows what it stands for. */
const CHEAP = '$argon2id$v=19$m=19456,t=2,p=1$';
const checksOwn = (rt, password, hash, loc) => {
  const [, , , , salt, sum] = hash.split('$');
  if (!rt.hashes?.has(hash)) throw new PLError('the simulator does not work out Argon2id, so it only knows a hash that `crypto.hash_password` has made in the same run', loc);
  return plain64(sha256([...utf8(salt), ...utf8(password)])) === sum;
};
function isPassword(rt, [password, hash], loc) {
  const parts = hash.split('$');
  if (parts[1] === 'argon2id' && parts.length === 6 && from64(parts[4]) && from64(parts[5])?.length) return checksOwn(rt, password, hash, loc);
  const [, kind, rounds, salt, sum] = parts, count = Number(/^i=(\d+)$/.exec(rounds ?? '')?.[1] ?? 0);
  if (kind !== 'pbkdf2-sha256' || parts.length !== 5 || !count || count > 20_000_000 || !from64(salt)?.length || !from64(sum)?.length) return false;
  return same(pbkdf2(utf8(password), from64(salt), checkRounds(count, loc), from64(sum).length), from64(sum));
}
const checkRounds = (n, loc) => {
  if (n < 1 || n > 20_000_000) throw new PLError(`a key takes 1 to 20000000 rounds, and not ${n}`, loc);
  if (n > MOST_ROUNDS) throw new PLError(`the simulator works out ${MOST_ROUNDS.toLocaleString('en-US')} rounds at most, and this asks for ${n}`, loc);
  return Number(n);
};
function isOutdated(hash) {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$[^$]*\$[^$]*$/.exec(hash);
  return !m || Number(m[1]) < 19456 || Number(m[2]) < 2;
}

const bytes = (data) => new Bytes(data);
const needs = (what, length, data, make) => (data.data.length === length ? variant('Ok', bytes(make())) : variant('Err', `${what} has ${length} bytes, and this one has ${data.data.length}`));

export const CRYPTO = {
  'crypto.sha256': (rt, [data]) => bytes(sha256(data.data)),
  'crypto.sha512': (rt, [data]) => bytes(sha512(data.data)),
  'crypto.hmac': (rt, [key, data]) => bytes(hmac(key.data, data.data)),
  'crypto.sha1': (rt, [data]) => bytes(sha1(data.data)),
  'crypto.hmac_sha1': (rt, [key, data]) => bytes(hmacSha1(key.data, data.data)),
  'crypto.rsa_sign': (rt, [key, data]) => rsaSign(key.data, data.data),
  'crypto.rsa_is_signed': (rt, [key, data, signature]) => rsaIsSigned(key.data, data.data, signature.data),
  'crypto.p256_sign': (rt, [secret, pub, data]) => p256Sign(secret.data, pub.data, data.data),
  'crypto.p256_is_signed': (rt, [pub, data, signature]) => p256IsSigned(pub.data, data.data, signature.data),
  'crypto.is_hmac': (rt, [key, data, code]) => same(hmac(key.data, data.data), code.data),
  'crypto.is_same': (rt, [a, b]) => same(a.data, b.data),
  'crypto.hash_password': (rt, [password]) => { const salt = plain64(random(16)), hash = `${CHEAP}${salt}$${plain64(sha256([...utf8(salt), ...utf8(password)]))}`; (rt.hashes ??= new Set()).add(hash); return hash; },
  'crypto.is_password': isPassword,
  'crypto.is_outdated': (rt, [hash]) => isOutdated(hash),
  'crypto.derive_key': (rt, [password, salt, rounds], loc) => bytes(pbkdf2(utf8(password), salt.data, checkRounds(rounds, loc))),
  'crypto.token': () => plain64(random(32)).replaceAll('+', '-').replaceAll('/', '_'),
  'crypto.public_key': (rt, [secret]) => needs('a secret key', 32, secret, () => publicKey(secret.data)),
  'crypto.sign': (rt, [secret, data]) => needs('a secret key', 32, secret, () => sign(secret.data, data.data)),
  'crypto.is_signed': (rt, [pub, data, signature]) => isSigned(pub.data, data.data, signature.data),
  'crypto.seal': (rt, [key, data]) => needs('a key', 32, key, () => { const nonce = random(12), [out, tag] = gcm(key.data, nonce, data.data, true); return [...nonce, ...out, ...tag]; }),
  'crypto.open': (rt, [key, sealed]) => {
    if (key.data.length !== 32) return needs('a key', 32, key);
    const all = sealed.data, wrong = variant('Err', 'this was not sealed with this key, or somebody changed it');
    if (all.length < 28) return wrong;
    const [out, tag] = gcm(key.data, all.slice(0, 12), all.slice(12, -16), false);
    return same(tag, all.slice(-16)) ? variant('Ok', bytes(out)) : wrong;
  },
};
