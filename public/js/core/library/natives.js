import { PLError } from '../errors.js';
import { NONE, float } from '../values.js';
import { dataOf } from '../formats.js';
import { ASSETS } from './assets.js';
import { CLUSTER } from './cluster.js';
import { CRYPTO } from './crypto.js';
import { DATA, made } from './data.js';
import { FILES } from './files.js';
import { HTTP } from './http.js';
import { SYSTEM } from './system.js';
import { TCP } from './net.js';
import { OPENAPI } from './openapi.js';
import { MATH } from './math.js';
import { regexNatives } from './regex.js';
import { storeNatives } from './store.js';
import { TEXTS } from './texts.js';
import { TOPICS } from './topics.js';
import { URLS } from './urls.js';
import { timeNatives } from './zones.js';

/**
 * What the simulator does where the library says `extern`, by `module.name` or, where versions differ,
 * by `module.name/2` with the number of parameters. A function here also goes before one that is written
 * in the language. Each gets the interpreter, the arguments, where it is called, the type to read, and what
 * the type parameters of the function stand for.
 */

const nothing = () => undefined;

/** The groups that a number is sorted into, as Prometheus writes them. */
const labels = (rt, values, loc) => { const all = [...dataOf(rt, values, loc)]; return all.length ? `{${all.map(([k, v]) => `${k}=${JSON.stringify(typeof v === 'string' ? v : v?.text ?? String(v))}`).join(',')}}` : ''; };
/** Keeps a number under its name and group. */
const number = (rt, kind, name, group, change) => { const all = rt.metrics ??= new Map(), key = `${kind} ${name.replace(/[^\w:]/g, '_')}`; const own = all.get(key) ?? all.set(key, new Map()).get(key); own.set(group, change(own.get(group))); };
const metrics = {
  'metrics.add': (rt, [values, name, amount], loc) => number(rt, 'counter', name, labels(rt, values, loc), (n = 0) => n + Number(amount)),
  'metrics.set': (rt, [values, name, value], loc) => number(rt, 'gauge', name, labels(rt, values, loc), () => value.v),
  'metrics.keep': (rt, [values, name, value], loc) => number(rt, 'summary', name, labels(rt, values, loc), ([count, sum] = [0, 0]) => [count + 1, sum + value.v]),
  'metrics.clock': (rt) => float(rt.clock / 1000),
  'metrics.text': (rt) => [...rt.metrics ?? []].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([key, groups]) => {
    const [kind, plain] = key.split(' '), name = kind === 'counter' ? `${plain}_total` : plain;
    return [`# TYPE ${name} ${kind}`, ...[...groups].flatMap(([group, v]) => (kind === 'summary' ? [`${name}_sum${group} ${v[1]}`, `${name}_count${group} ${v[0]}`] : [`${name}${group} ${v}`]))];
  }).map((l) => `${l}\n`).join(''),
};

export const NATIVES = {
  ...ASSETS,
  ...DATA,
  ...TEXTS,
  ...MATH,
  ...URLS,
  ...OPENAPI,
  ...regexNatives(made),
  ...timeNatives(made),
  ...metrics,
  ...CRYPTO,
  ...CLUSTER,
  ...TOPICS,
  ...FILES,
  ...TCP,
  ...SYSTEM,
  ...HTTP,
  ...storeNatives(made),
  // There is no collector here that would want to know.
  'traces.note': nothing, 'traces.rename': nothing, 'traces.finish': nothing, 'traces.id': () => NONE, 'traces.begin': () => 0,
  'io.read_all': (rt, args, loc) => { throw new PLError('nobody can type anything in here, so there is no input to read', loc); },
};
