import { Bytes, NONE, Sized, isInt, smallest, tuple, variant } from '../values.js';
import { PLError } from '../errors.js';

/**
 * Databases, in memory. The simulator has no SQL: it knows the statements that `kv` and `jobs` send,
 * word by word, and does with a list what each of them says. So everything else in these two modules
 * runs as it stands in the library. Any other statement ends the program with a clear message.
 */

const BUSY = 15_000;
const order = (a, b) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; };
const same = (a, b) => order(a, b) === 0;
const copyOf = (data) => ({ last: data.last, kv: data.kv.map((r) => ({ ...r })), jobs: data.jobs.map((r) => ({ ...r })) });
const maybe = (x) => (x === null ? NONE : variant('Some', x));
const unmaybe = (x) => (x === NONE || x?.name === 'None' ? null : x?.name === 'Some' ? x.args[0] : x);

const isNow = (r, now) => r.expires === null || r.expires > now;
const row = (data, store, key) => data.kv.find((r) => r.store === store && same(r.key, key.data));
/** Changes some rows, and says how many. */
const change = (rows, fields) => { for (const r of rows) Object.assign(r, fields); return rows.length; };
const drop = (data, table, test) => { const left = data[table].filter((r) => !test(r)); const count = data[table].length - left.length; data[table] = left; return count; };
const job = (data, id) => data.jobs.filter((j) => j.id === id);

/** What each statement does: with the tables, its values, and `now` where it is not one of them. A `Run` gives how many rows it changed, the others give rows. */
const KNOWN = {
  // ---- kv
  'create table if not exists _kv (store text, key blob, value text not null, expires integer, primary key (store, key)) without rowid; create index if not exists _kv_expires on _kv (expires) where expires is not null': () => 0,
  'select value from _kv where store = ? and key = ? and (expires is null or expires > ?)': (data, [store, key, now]) => { const r = row(data, store, key); return r && isNow(r, now) ? [r.value] : []; },
  'select 1 from _kv where store = ? and key = ? and (expires is null or expires > ?)': (data, [store, key, now]) => { const r = row(data, store, key); return r && isNow(r, now) ? [1] : []; },
  'delete from _kv where expires <= ?': (data, [now]) => drop(data, 'kv', (r) => !isNow(r, now)),
  'delete from _kv where store = ? and key = ?': (data, [store, key]) => drop(data, 'kv', (r) => r.store === store && same(r.key, key.data)),
  'update _kv set value = ? where store = ? and key = ?': (data, [value, store, key]) => { const r = row(data, store, key); return r ? change([r], { value }) : 0; },
  'select count(*) from _kv where store = ? and (expires is null or expires > ?)': (data, [store, now]) => [data.kv.filter((r) => r.store === store && isNow(r, now)).length],
  'insert or replace into _kv (store, key, value, expires) values (?, ?, ?, ?)': (data, [store, key, value, expires]) => { const r = row(data, store, key); if (r) return change([r], { value, expires }); data.kv.push({ store, key: key.data, value, expires }); return 1; },
  'select key, value from _kv where store = ? and key >= ? and key < ? and (expires is null or expires > ?) order by key limit ?': (data, [store, from, to, now, limit]) => {
    const all = data.kv.filter((r) => r.store === store && order(r.key, from.data) >= 0 && order(r.key, to.data) < 0 && isNow(r, now)).sort((a, b) => order(a.key, b.key));
    return (limit < 0 ? all : all.slice(0, Number(limit))).map((r) => tuple([new Bytes(r.key), r.value]));
  },
  // ---- jobs
  'create table if not exists _jobs ( id integer primary key, queue text not null, job text not null, planned integer not null, starts integer not null, tries integer not null default 0, error text, has_failed integer not null default 0, name text, every integer, unique (queue, name) ); create index if not exists _jobs_next on _jobs (queue, starts) where has_failed = 0': () => 0,
  'insert into _jobs (queue, job, planned, starts) values (?, ?, ?, ?)': (data, [queue, text, planned, starts]) => addJob(data, { queue, job: text, planned, starts }),
  'insert into _jobs (queue, name, every, job, planned, starts) values (?1, ?2, ?3, ?4, ?5, ?5) on conflict (queue, name) do update set planned = case when every = excluded.every then planned else excluded.planned end, starts = case when every = excluded.every then starts else excluded.starts end, every = excluded.every, job = excluded.job': (data, [queue, name, every, text, now]) => {
    const old = data.jobs.find((j) => j.queue === queue && j.name === name);
    return old ? change([old], { job: text, every, ...(old.every !== every && { planned: now, starts: now }) }) : addJob(data, { queue, name, every, job: text, planned: now, starts: now });
  },
  'delete from _jobs where queue = ? and name = ?': (data, [queue, name]) => drop(data, 'jobs', (j) => j.queue === queue && j.name === name),
  'select count(*) from _jobs where queue = ? and has_failed = 0': (data, [queue]) => [data.jobs.filter((j) => j.queue === queue && !j.hasFailed).length],
  'select id, job, error from _jobs where queue = ? and has_failed = 1 order by id desc limit 1000': (data, [queue]) => data.jobs.filter((j) => j.queue === queue && j.hasFailed).reverse().slice(0, 1000).map((j) => tuple([j.id, j.job, j.error])),
  'update _jobs set has_failed = 0, tries = 0, starts = ? where queue = ? and id = ? and has_failed = 1': (data, [starts, queue, id]) => change(job(data, id).filter((j) => j.queue === queue && j.hasFailed), { hasFailed: false, tries: 0, starts }),
  'delete from _jobs where queue = ? and id = ? and has_failed = 1': (data, [queue, id]) => drop(data, 'jobs', (j) => j.queue === queue && j.id === id && j.hasFailed),
  'update _jobs set starts = ? where id = ? and starts < ?': (data, [starts, id, before]) => change(job(data, id).filter((j) => j.starts < before), { starts }),
  'update _jobs set starts = ?, tries = tries + 1 where id in (select id from _jobs where queue = ? and has_failed = 0 and starts <= ? order by starts, id limit ?) returning id, job, tries, planned, every': (data, [starts, queue, now, limit], taken) => {
    const all = data.jobs.filter((j) => j.queue === queue && !j.hasFailed && j.starts <= now).sort((a, b) => a.starts - b.starts || a.id - b.id).slice(0, Number(limit));
    for (const j of all) Object.assign(j, { starts, tries: j.tries + 1 });
    return all.map(taken);
  },
  'delete from _jobs where id = ?': (data, [id]) => drop(data, 'jobs', (j) => j.id === id),
  'update _jobs set has_failed = 1, error = ? where id = ?': (data, [error, id]) => change(job(data, id), { hasFailed: true, error }),
  'update _jobs set starts = ?, error = ? where id = ?': (data, [starts, error, id]) => change(job(data, id), { starts, error }),
  'update _jobs set planned = ?, starts = ?, tries = 0, error = ? where id = ?': (data, [planned, starts, error, id]) => change(job(data, id), { planned, starts, tries: 0, error }),
};
function addJob(data, fields) { data.jobs.push({ id: ++data.last, tries: 0, error: null, hasFailed: false, name: null, every: null, ...fields }); return 1; }

const plain = (sql) => sql.trim().replace(/\s+/g, ' ');
/** Whether a statement of the library is one of those that are known here. */
export const isKnown = (sql) => Object.hasOwn(KNOWN, plain(sql));

const door = (rt, number) => rt.doors[number - 1];
const closed = () => variant('Err', 'this database is closed');
/** Statements wait while a transaction of somebody else is open. Those that only read see what was there before it. */
function* statement(made, rt, [turn, sql, values], loc) {
  const own = door(rt, turn);
  const known = KNOWN[plain(sql)];
  if (!known) throw new PLError(`the simulator has no SQL: it only knows what \`kv\` and \`jobs\` ask a database. This one is \`${plain(sql).slice(0, 80)}\``, loc);
  if (!own || own.isOver) return closed();
  const { base } = own;
  const isForeign = () => base.tx && !own.within.includes(base.tx);
  if (isForeign() && !/^select/.test(plain(sql))) {
    const due = rt.timer(BUSY);
    yield* rt.wait(() => !isForeign() || due.done, loc);
    rt.cancel(due);
    if (isForeign()) return variant('Err', `the database is busy: after ${BUSY} ms it was still not the turn of this, so nothing was done. Inside of a transaction, use the address that it gives`);
  }
  const given = values === undefined ? [] : values?.k === 'tuple' ? values.items : [values];
  const data = isForeign() ? base.before : base.data;
  const taken = (j) => rt.construct(rt.ofLibrary('jobs', 'Taken'), Object.entries({ id: j.id, job: j.job, tries: j.tries, planned: j.planned, every: maybe(j.every) }).map(([name, value]) => ({ name, value })), loc);
  return variant('Ok', known(data, given.map(unmaybe), taken));
}

// ---- keys as bytes that have the order of the keys

const [BYTES, TEXT, NUMBER, BOOL] = [1, 2, 3, 4];
/** What ends a text cannot be in it, so a 0 inside is written as two bytes. */
const ended = (kind, data) => [kind, ...data.flatMap((b) => (b === 0 ? [0, 255] : [b])), 0];
function writeKey(rt, v) {
  if (typeof v === 'string') return ended(TEXT, [...new TextEncoder().encode(v)]);
  if (v instanceof Bytes) return ended(BYTES, v.data);
  if (typeof v === 'boolean') return [BOOL, Number(v)];
  if (isInt(v) || v instanceof Sized) {
    const isUnsigned = v instanceof Sized && v.type.startsWith('U');
    const n = BigInt.asUintN(64, BigInt(v instanceof Sized ? v.v : v)) ^ (isUnsigned ? 0n : 1n << 63n);
    return [NUMBER, ...Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(56 - i * 8)) & 255n))];
  }
  return (v.k === 'tuple' ? v.items : [...v.fields.values()]).flatMap((x) => writeKey(rt, x));
}
/** The key that `writeKey` made these bytes of, or null if it had another type. */
function readKey(rt, data, type, loc) {
  let at = 0;
  const read = (t) => {
    const decl = rt.decls.get(t.name);
    if (t.name === 'Tuple') { const items = []; for (const a of t.args) { const x = read(a); if (x === null) return null; items.push(x); } return tuple(items); }
    if (decl?.distinct) { const x = read(decl.variants[0].fields[0].ann); return x === null ? null : rt.construct(rt.globals.find(decl.name).value, [{ value: x }], loc); }
    if (t.name === 'String' || t.name === 'Bytes') {
      if (data[at++] !== (t.name === 'String' ? TEXT : BYTES)) return null;
      const out = [];
      for (; at < data.length; at++) { if (data[at] !== 0) out.push(data[at]); else if (data[at + 1] === 255) { out.push(0); at++; } else break; }
      at++;
      return t.name === 'Bytes' ? new Bytes(out) : new TextDecoder().decode(new Uint8Array(out));
    }
    if (t.name === 'Bool') return data[at++] === BOOL ? data[at++] === 1 : null;
    if (data[at++] !== NUMBER) return null;
    let n = 0n;
    for (let i = 0; i < 8; i++) n = (n << 8n) | BigInt(data[at++]);
    if (!t.name.startsWith('U')) n = BigInt.asIntN(64, n ^ (1n << 63n));
    return t.name === 'Int' ? smallest(n) : new Sized(t.name, smallest(n));
  };
  const out = read(type);
  return at === data.length ? out : null;
}

export const storeNatives = (made) => {
  const ask = (rt, args, loc) => statement(made, rt, args, loc);
  return {
    'sqlite.connect': (rt, [path]) => {
      const all = rt.databases ??= new Map();
      const base = (path !== ':memory:' && all.get(path)) || { data: { last: 0, kv: [], jobs: [] }, before: null, tx: null };
      if (path !== ':memory:') all.set(path, base);
      return variant('Ok', (rt.doors ??= []).push({ base, within: [], isOver: false }));
    },
    'sqlite.own': () => undefined,
    'sqlite.opener': (rt) => rt.current.ref ?? rt.current,
    'sqlite.line_up': (rt, [number]) => number,
    'sqlite.shut': (rt, [number]) => { door(rt, number).isOver = true; },
    'sqlite.run': ask,
    'sqlite.query': ask,
    *'sqlite.first'(rt, args, loc) { const found = yield* ask(rt, args, loc); return found.name === 'Err' ? found : variant('Ok', maybe(found.args[0][0] ?? null)); },
    /** One transaction at a time. Inside of one, another begins at once and only takes back its own part. */
    *'sqlite.begin'(rt, [number], loc) {
      const own = door(rt, number);
      if (!own || own.isOver) return closed();
      const { base } = own;
      yield* rt.wait(() => !base.tx || own.within.includes(base.tx), loc);
      const tx = { outer: base.tx, undo: copyOf(base.data) };
      if (!base.tx) base.before = tx.undo;
      base.tx = tx;
      return variant('Ok', rt.doors.push({ base, within: [...own.within, tx], tx, isOver: false }));
    },
    'sqlite.finish': (rt, [number, keeps], loc) => {
      const own = door(rt, number);
      if (own.isOver) return closed();
      own.isOver = true;
      if (!keeps) own.base.data = own.tx.undo;
      own.base.tx = own.tx.outer;
      return rt.outcome(null, undefined, loc);
    },
    'kv.write_key': (rt, [key]) => new Bytes(writeKey(rt, key)),
    'kv.read_key': (rt, [data], loc, type) => { const key = readKey(rt, data.data, type, loc); return key === null ? variant('Err', 'a key does not fit its type') : variant('Ok', key); },
  };
};
