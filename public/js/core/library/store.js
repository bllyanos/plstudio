import { Bytes, NONE, Sized, isInt, smallest, tuple, variant } from '../values.js';
import { PLError } from '../errors.js';
import { Digits, dataOf } from '../formats.js';

/**
 * Databases, in memory. The simulator has no SQL: it knows the statements that `kv` and `jobs` send,
 * word by word, and does with a list what each of them says. So everything else in these two modules
 * runs as it stands in the library. Any other statement ends the program with a clear message.
 */

const BUSY = 15_000;
const order = (a, b) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; };
const same = (a, b) => order(a, b) === 0;
const TABLES = ['kv', 'jobs', 'watches', 'news'];
const copyOf = (data) => ({ last: data.last, ...Object.fromEntries(TABLES.map((t) => [t, data[t].map((r) => ({ ...r }))])) });
/** What the database itself has to say about a statement. */
class Unknown extends Error {}
const maybe = (x) => (x === null ? NONE : variant('Some', x));
const unmaybe = (x) => (x === NONE || x?.name === 'None' ? null : x?.name === 'Some' ? x.args[0] : x);

const isNow = (r, now) => r.expires === null || r.expires > now;
const row = (data, store, key) => data.kv.find((r) => r.store === store && same(r.key, key.data));
/** Changes some rows, and says how many. */
const change = (rows, fields) => { for (const r of rows) Object.assign(r, fields); return rows.length; };
const drop = (data, table, test) => { const left = data[table].filter((r) => !test(r)); const count = data[table].length - left.length; data[table] = left; return count; };
const job = (data, id) => data.jobs.filter((j) => j.id === id);
/** The job that a worker has. If somebody else took it meanwhile, it has another number of tries. */
const taken = (data, id, tries) => job(data, id).filter((j) => j.tries === tries);
const isIn = (r, store, from, to) => r.store === store && order(r.key, from) >= 0 && order(r.key, to) < 0;
/** Notes for everybody who watches that something is different with these keys. */
function changed(data, rows) {
  for (const r of rows) for (const w of data.watches) if (isIn(r, w.store, w.from, w.to)) {
    data.news = data.news.filter((n) => n.watch !== w.id || !same(n.key, r.key));
    data.news.push({ number: ++data.last, watch: w.id, key: r.key });
  }
  return rows.length;
}
const put = (rows, data, fields) => { change(rows, fields); return changed(data, rows); };
const remove = (data, test) => { const gone = data.kv.filter(test); data.kv = data.kv.filter((r) => !gone.includes(r)); return changed(data, gone); };

/** What each statement does with the tables and its values, which come in a row or by name. A `Run` gives how many rows it changed, the others give rows. `row` makes a struct of the library. */
const KNOWN = {
  // ---- kv
  'create table if not exists _kv (store text, key blob, value text not null, expires integer, primary key (store, key)) without rowid; create index if not exists _kv_expires on _kv (expires) where expires is not null': () => 0,
  'select value from _kv where store = ? and key = ? and (expires is null or expires > ?)': (data, [store, key, now]) => { const r = row(data, store, key); return r && isNow(r, now) ? [r.value] : []; },
  'select 1 from _kv where store = ? and key = ? and (expires is null or expires > ?)': (data, [store, key, now]) => { const r = row(data, store, key); return r && isNow(r, now) ? [1] : []; },
  'delete from _kv where expires <= ?': (data, [now]) => remove(data, (r) => !isNow(r, now)),
  'delete from _kv where store = ? and key = ?': (data, [store, key]) => remove(data, (r) => r.store === store && same(r.key, key.data)),
  'update _kv set value = ? where store = ? and key = ?': (data, [value, store, key]) => { const r = row(data, store, key); return r ? put([r], data, { value }) : 0; },
  'select count(*) from _kv where store = ? and (expires is null or expires > ?)': (data, [store, now]) => [data.kv.filter((r) => r.store === store && isNow(r, now)).length],
  'insert or replace into _kv (store, key, value, expires) values (?, ?, ?, ?)': (data, [store, key, value, expires]) => { const r = row(data, store, key); if (r) return put([r], data, { value, expires }); const own = { store, key: key.data, value, expires }; data.kv.push(own); return changed(data, [own]); },
  'select key, value from _kv where store = ? and key >= ? and key < ? and (expires is null or expires > ?) order by key limit ?': (data, [store, from, to, now, limit]) => {
    const all = data.kv.filter((r) => r.store === store && order(r.key, from.data) >= 0 && order(r.key, to.data) < 0 && isNow(r, now)).sort((a, b) => order(a.key, b.key));
    return (limit < 0 ? all : all.slice(0, Number(limit))).map((r) => tuple([new Bytes(r.key), r.value]));
  },
  'insert into _kv_watches (store, start, stop) values (?, ?, ?) returning id': (data, [store, from, to]) => { data.watches.push({ id: ++data.last, store, from: from.data, to: to.data }); return [data.last]; },
  'delete from _kv_watches where id = ?': (data, [id]) => drop(data, 'watches', (w) => w.id === id),
  'delete from _kv_news where watch = ?': (data, [watch]) => drop(data, 'news', (n) => n.watch === watch),
  'delete from _kv where store = ? and key >= ? and key < ? and expires <= ?': (data, [store, from, to, now]) => remove(data, (r) => isIn(r, store, from.data, to.data) && !isNow(r, now)),
  'delete from _kv_news where number in (select number from _kv_news where watch = ? order by number limit 100) returning number, key, (select value from _kv where store = ? and _kv.key = _kv_news.key and (expires is null or expires > ?)) as value, (select expires from _kv where store = ? and _kv.key = _kv_news.key) as expires': (data, [watch, store, now], make) => {
    const all = data.news.filter((n) => n.watch === watch).slice(0, 100);
    data.news = data.news.filter((n) => !all.includes(n));
    return all.map(({ number, key: own }) => { const key = new Bytes(own), r = row(data, store, key); return make('kv', 'News', { number, key, value: maybe(r && isNow(r, now) ? r.value : null), expires: maybe(r?.expires ?? null) }); });
  },
  'select expires from _kv where expires is not null and store = ? and key >= ? and key < ? order by expires limit 1': (data, [store, from, to]) => data.kv.filter((r) => r.expires !== null && isIn(r, store, from.data, to.data)).map((r) => r.expires).sort((a, b) => a - b).slice(0, 1),
  // ---- jobs
  'create table if not exists _jobs ( id integer primary key, queue text not null, job text not null, planned integer not null, starts integer not null, tries integer not null default 0, error text, has_failed integer not null default 0, name text, every integer, schedule text, unique (queue, name) ); create index if not exists _jobs_next on _jobs (queue, starts) where has_failed = 0': () => 0,
  "select count(*) from pragma_table_info('_jobs') where name = 'schedule'": () => [1],
  'alter table _jobs add column schedule text': () => 0, // only for tables from before, which are not here
  'select version()': () => { throw new Unknown('no such function: version'); }, // `jobs` asks this to know a Postgres
  'insert into _jobs (queue, job, planned, starts) values (:queue, :job, :now + :moment, :now + :moment)': (data, { queue, job: text, now, moment }) => addJob(data, { queue, job: text, planned: now + moment, starts: now + moment }),
  'insert into _jobs (queue, job, planned, starts) values (:queue, :job, :moment, :moment)': (data, { queue, job: text, moment }) => addJob(data, { queue, job: text, planned: moment, starts: moment }),
  'insert into _jobs (queue, name, every, job, planned, starts) values (:queue, :name, :every, :job, :now, :now) on conflict (queue, name) do update set planned = case when _jobs.every = excluded.every then _jobs.planned else excluded.planned end, starts = case when _jobs.every = excluded.every then _jobs.starts else excluded.starts end, every = excluded.every, schedule = null, job = excluded.job': (data, { queue, name, every, job: text, now }) => {
    const old = data.jobs.find((j) => j.queue === queue && j.name === name);
    return old ? change([old], { job: text, every, schedule: null, ...(old.every !== every && { planned: now, starts: now }) }) : addJob(data, { queue, name, every, job: text, planned: now, starts: now });
  },
  'insert into _jobs (queue, name, schedule, job, planned, starts) values (:queue, :name, :schedule, :job, :first, :first) on conflict (queue, name) do update set planned = case when _jobs.schedule = excluded.schedule then _jobs.planned else excluded.planned end, starts = case when _jobs.schedule = excluded.schedule then _jobs.starts else excluded.starts end, every = null, schedule = excluded.schedule, job = excluded.job': (data, { queue, name, schedule, job: text, first }) => {
    const old = data.jobs.find((j) => j.queue === queue && j.name === name);
    return old ? change([old], { job: text, every: null, schedule, ...(old.schedule !== schedule && { planned: first, starts: first }) }) : addJob(data, { queue, name, schedule, job: text, planned: first, starts: first });
  },
  'delete from _jobs where queue = :queue and name = :name': (data, { queue, name }) => drop(data, 'jobs', (j) => j.queue === queue && j.name === name),
  'select starts from _jobs where queue = :queue and has_failed = 0 order by starts limit 1': (data, { queue }) => data.jobs.filter((j) => j.queue === queue && !j.hasFailed).map((j) => j.starts).sort((a, b) => a - b).slice(0, 1),
  'select count(*) from _jobs where queue = :queue and has_failed = 0': (data, { queue }) => [data.jobs.filter((j) => j.queue === queue && !j.hasFailed).length],
  'select id, job, error from _jobs where queue = :queue and has_failed = 1 order by id desc limit 1000': (data, { queue }) => data.jobs.filter((j) => j.queue === queue && j.hasFailed).reverse().slice(0, 1000).map((j) => tuple([j.id, j.job, j.error])),
  'update _jobs set has_failed = 0, tries = 0, starts = :now where queue = :queue and id = :id and has_failed = 1': (data, { queue, id, now }) => change(job(data, id).filter((j) => j.queue === queue && j.hasFailed), { hasFailed: false, tries: 0, starts: now }),
  'delete from _jobs where queue = :queue and id = :id and has_failed = 1': (data, { queue, id }) => drop(data, 'jobs', (j) => j.queue === queue && j.id === id && j.hasFailed),
  'update _jobs set starts = :now + 30000 where id = :id and tries = :tries and starts < :now + 15000': (data, { id, tries, now }) => change(taken(data, id, tries).filter((j) => j.starts < now + 15_000), { starts: now + 30_000 }),
  'update _jobs set starts = :now + 30000, tries = tries + 1 where id in (select id from _jobs where queue = :queue and has_failed = 0 and starts <= :now order by starts, id limit :count) returning _jobs.id, job, tries, planned, every, schedule': (data, { queue, now, count }, row) => {
    const all = data.jobs.filter((j) => j.queue === queue && !j.hasFailed && j.starts <= now).sort((a, b) => a.starts - b.starts || a.id - b.id).slice(0, count);
    for (const j of all) Object.assign(j, { starts: now + 30_000, tries: j.tries + 1 });
    return all.map((j) => row('jobs', 'Taken', { id: j.id, job: j.job, tries: j.tries, planned: j.planned, every: maybe(j.every), schedule: maybe(j.schedule) }));
  },
  'delete from _jobs where id = :id and tries >= :tries': (data, { id, tries }) => drop(data, 'jobs', (j) => j.id === id && j.tries >= tries),
  'update _jobs set has_failed = 1, error = :error where id = :id and tries = :tries': (data, { id, tries, error }) => change(taken(data, id, tries), { hasFailed: true, error }),
  'update _jobs set planned = :wait, starts = :wait, tries = 0, error = :error where id = :id and tries = :tries': (data, { id, tries, error, wait }) => change(taken(data, id, tries), { planned: wait, starts: wait, tries: 0, error }),
  'update _jobs set starts = :now + :wait, error = :error where id = :id and tries = :tries': (data, { id, tries, error, now, wait }) => change(taken(data, id, tries), { starts: now + wait, error }),
  'update _jobs set planned = planned + ((:now - planned) / :wait + 1) * :wait, starts = planned + ((:now - planned) / :wait + 1) * :wait, tries = 0, error = :error where id = :id and tries = :tries': (data, { id, tries, error, now, wait }) => taken(data, id, tries).reduce((n, j) => { const at = j.planned + (Math.trunc((now - j.planned) / wait) + 1) * wait; return n + change([j], { planned: at, starts: at, tries: 0, error }); }, 0),
};
function addJob(data, fields) { data.jobs.push({ id: ++data.last, tries: 0, error: null, hasFailed: false, name: null, every: null, schedule: null, ...fields }); return 1; }

const plain = (sql) => sql.trim().replace(/\s+/g, ' ');
/** What a statement does. The tables for those who watch are made by several at once, and here they are always there. */
const doing = (sql) => (Object.hasOwn(KNOWN, plain(sql)) ? KNOWN[plain(sql)] : plain(sql).startsWith('create temp table if not exists _kv_watches ') ? () => 0 : null);
/** Whether a statement of the library is one of those that are known here. What is put into it when it runs can be anything. */
export const isKnown = (sql) => { const like = new RegExp(`^${plain(sql).split(/#\{[^}]*\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`); return Object.keys(KNOWN).some((known) => like.test(known)); };

const door = (rt, number) => rt.doors[number - 1];
const closed = () => variant('Err', 'this database is closed');
/** The values of `:name` and the like. */
const byName = (rt, values, loc) => Object.fromEntries([...dataOf(rt, values, loc)].map(([name, x]) => [name, x instanceof Digits ? Number(x.text) : x]));
/** Statements wait while a transaction of somebody else is open. Those that only read see what was there before it. */
function* statement(made, rt, [turn, sql, values], loc) {
  const own = door(rt, turn);
  const known = doing(sql);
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
  const given = values === undefined ? [] : values?.k === 'tuple' ? values.items.map(unmaybe) : values?.k === 'map' ? byName(rt, values, loc) : [unmaybe(values)];
  const data = isForeign() ? base.before : base.data;
  try { return variant('Ok', known(data, given, (module, name, fields) => made(rt, module, name, fields, loc))); } catch (e) {
    if (e instanceof Unknown) return variant('Err', e.message);
    throw e;
  }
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
      const base = (path !== ':memory:' && all.get(path)) || { data: { last: 0, ...Object.fromEntries(TABLES.map((t) => [t, []])) }, before: null, tx: null };
      if (path !== ':memory:') all.set(path, base);
      return variant('Ok', (rt.doors ??= []).push({ base, within: [], isOver: false }));
    },
    // What a constraint says of itself, and who had to wait for too long.
    'sqlite.is_conflict': (rt, [error]) => error.startsWith('UNIQUE constraint failed: '),
    'sqlite.is_busy': (rt, [error]) => ['the database is busy: ', 'database is locked: '].some((b) => error.startsWith(b)),
    'jobs.is_paused': (rt) => Boolean(rt.isPaused),
    'sqlite.own': () => undefined,
    'sqlite.opener': (rt) => rt.current.ref ?? rt.current,
    'sqlite.line_up': (rt, [number]) => number,
    /** Waits until something that somebody watches is different, for everybody and not only in a transaction. */
    *'sqlite.next_news'(rt, [number, watch, limit], loc) {
      const own = door(rt, number);
      if (!own || own.isOver) return closed();
      if (own.tx) return variant('Err', 'a transaction cannot be watched, as nobody else sees what happens in there. Watch the store outside of it');
      const { base } = own, due = rt.timer(Math.max(0, Number(limit)));
      const isThere = () => (base.tx ? base.before : base.data).news.some((n) => n.watch === watch);
      yield* rt.wait(() => own.isOver || due.done || isThere(), loc);
      rt.cancel(due);
      return own.isOver ? closed() : variant('Ok', isThere());
    },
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
    'kv.opener': (rt) => rt.current.ref ?? rt.current,
    'kv.write_key': (rt, [key]) => new Bytes(writeKey(rt, key)),
    'kv.read_key': (rt, [data], loc, type) => { const key = readKey(rt, data.data, type, loc); return key === null ? variant('Err', 'a key does not fit its type') : variant('Ok', key); },
  };
};
