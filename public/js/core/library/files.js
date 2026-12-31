import { Bytes, NONE, variant } from '../values.js';
import { PLError } from '../errors.js';
import { made } from './data.js';
import { crc } from './gzip.js';

/** Files, on a disk that only this run of the program has. A path that nobody made is not there. */

const MOST = 10_000_000; // bytes on the disk
const NOWHERE = '/dev/null';
const encoder = new TextEncoder();
const bytesOf = (data) => (typeof data === 'string' ? [...encoder.encode(data)] : data.data);
/** A text if the bytes are one, or null. */
const textOf = (data) => { if (typeof data === 'string') return data; try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(data.data)); } catch { return null; } };
const clean = (path) => { const parts = []; for (const p of path.split('/')) if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); return (path.startsWith('/') ? '/' : '') + parts.join('/') || '.'; };
const parentOf = (path) => { const i = path.lastIndexOf('/'); return i === -1 ? '.' : path.slice(0, i) || '/'; };

function foldersOf(rt) {
  if (!rt.folders) {
    rt.folders = new Set(['.', '/', '/tmp']);
    rt.disk.set(NOWHERE, ''); // what goes there is gone
    for (const path of rt.disk.keys()) for (let p = parentOf(path); !rt.folders.has(p); p = parentOf(p)) rt.folders.add(p);
  }
  return rt.folders;
}
// Programs ask with `files.is_missing` what an error is about, so no other one may look like these.
const MISSING = ['there is no file ', 'there is no folder '];
const isMissing = (text) => MISSING.some((m) => text.startsWith(m));
/** A path at the beginning of an error. One that begins like the errors above gets a `./`, and is still the same. */
const named = (path) => (isMissing(path) ? `./${path}` : path);
/** Why there is no such file to read. */
const missing = (rt, path) => (!path ? `there is no file ${path}` : foldersOf(rt).has(clean(path)) ? `${named(path)} is a folder` : rt.disk.has(clean(path)) ? null : `there is no file ${path}`);
function put(rt, path, data) {
  const own = clean(path);
  if (foldersOf(rt).has(own)) return `${named(path)} is a folder`;
  if (!foldersOf(rt).has(parentOf(own))) return `there is no folder for ${path}`;
  if (own === NOWHERE) return null;
  let size = data.length ?? data.data.length;
  for (const [other, x] of rt.disk) if (other !== own) size += x.length ?? x.data.length;
  if (size > MOST) return `${named(path)}: no space is left. The disk of the simulator has ${MOST / 1_000_000} MB`;
  rt.disk.set(own, data);
  tell(rt, own);
  return null;
}
/** Everybody who watches this path hears of it. */
function tell(rt, own) {
  for (const w of rt.watched ?? []) {
    if (w.closed || (w.only ? own !== w.own : own !== w.own && !own.startsWith(w.own === '.' ? '' : w.own === '/' ? '/' : `${w.own}/`))) continue;
    w.news.add(w.only || own === w.own ? w.path : `${w.path.replace(/\/+$/, '')}/${w.own === '.' ? own : own.slice(w.own === '/' ? 1 : w.own.length + 1)}`);
    if (w.waits) { w.waits = false; rt.rouse(w.owner); }
  }
}
const joined = (a, b) => (a === undefined ? b : typeof a === 'string' && typeof b === 'string' ? a + b : new Bytes([...bytesOf(a), ...bytesOf(b)]));
const inside = (rt, folder) => { const start = folder === '/' ? '/' : folder === '.' ? '' : `${folder}/`; return [...new Set([...rt.disk.keys(), ...foldersOf(rt)].filter((p) => p !== folder && p !== '.' && p !== '/' && p.startsWith(start) && (start || !p.startsWith('/'))).map((p) => p.slice(start.length).split('/')[0]))].sort(); };

/** `Reading`, `Writing`, `Adding` and `Changing`, as the library numbers them. */
const [READING, WRITING, ADDING] = [0, 1, 2];

/** The size of a file and a tag that is another one as soon as it changes, or null if there is no file. */
export function lookAt(rt, path) {
  const data = foldersOf(rt).has(clean(path)) ? undefined : rt.disk.get(clean(path));
  if (data === undefined) return null;
  const all = bytesOf(data);
  return [all.length, `"${crc(all).toString(16)}-${all.length.toString(16)}"`];
}

const ok = (rt, problem, value, loc) => rt.outcome(problem, problem ? null : value, loc);
const done = (rt, problem, loc) => (problem ? variant('Err', problem) : rt.outcome(null, undefined, loc));
const readText = (rt, path, make) => { const why = missing(rt, path); if (why) return variant('Err', why); const s = textOf(rt.disk.get(clean(path))); return s === null ? variant('Err', `${named(path)} is no text in UTF-8`) : variant('Ok', make(s)); };

function write(rt, file, data) {
  if (file.access === READING) return `${named(file.path)} can only be read`;
  const all = bytesOf(rt.disk.get(file.own) ?? '');
  const at = file.access === ADDING ? all.length : file.at;
  while (all.length < at) all.push(0);
  all.splice(at, data.length, ...data);
  if (file.access !== ADDING) file.at = at + data.length;
  return put(rt, file.path, new Bytes(all));
}
const handle = (rt, number) => rt.handles[number - 1];

/** `x/..` and an empty variable in front of `/` are mistakes that nobody wants to pay for with all their files. */
const isLikelyAMistake = (path) => ['', '.', '..'].includes(path.replace(/\/+$/, '').split('/').at(-1));
function remove(rt, own) {
  for (const all of [rt.disk, foldersOf(rt)]) for (const p of [...all.keys()]) if (p === own || p.startsWith(`${own}/`)) { all.delete(p); tell(rt, p); }
}
function infoOf(rt, path, loc) {
  const own = clean(path), isFolder = foldersOf(rt).has(own);
  const kind = rt.construct(rt.ofLibrary('files', isFolder ? 'Folder' : own === NOWHERE ? 'Other' : 'File'), [], loc);
  return made(rt, 'files', 'Info', { path, kind, size: isFolder ? 0 : bytesOf(rt.disk.get(own)).length, changed: Math.round(rt.began + rt.clock), mode: isFolder ? '755' : '644' }, loc);
}
function info(rt, [path], loc) {
  const isThere = path && (rt.disk.has(clean(path)) || foldersOf(rt).has(clean(path)));
  return isThere ? variant('Ok', infoOf(rt, path, loc)) : variant('Err', `there is no file ${path}`);
}
function copy(rt, [from, to], loc) {
  const why = foldersOf(rt).has(clean(from)) ? `${named(from)} is a folder, and \`files.copy_all\` copies those` : missing(rt, from) ?? (clean(from) === clean(to) ? `${named(from)} and ${to} are the same file` : null);
  return done(rt, why ?? put(rt, to, rt.disk.get(clean(from))), loc);
}
/** Everything at one place comes to another one as well. */
function copyTree(rt, from, to) {
  const [own, there] = [clean(from), clean(to)], folders = foldersOf(rt);
  if (!folders.has(own)) return missing(rt, from) ?? put(rt, to, rt.disk.get(own));
  if (there === own || there.startsWith(`${own}/`)) return `${named(to)} is inside of ${from}, so copying it would never end`;
  if (!folders.has(parentOf(there))) return `there is no folder for ${to}`;
  const place = (p) => there + p.slice(own.length), inThere = (p) => p === own || p.startsWith(`${own}/`);
  for (const p of [...folders].filter(inThere)) if (rt.disk.has(place(p))) return `${named(place(p))}: file exists`; else { folders.add(place(p)); tell(rt, place(p)); }
  for (const [p, data] of [...rt.disk].filter(([p]) => inThere(p))) { const why = put(rt, place(p), data); if (why) return why; }
  return null;
}
function rename(rt, [from, to], loc) {
  const [own, there] = [clean(from), clean(to)], isFolder = foldersOf(rt).has(own);
  if (!isFolder && !rt.disk.has(own)) return done(rt, `there is no file ${from}`, loc);
  if (own === there) return done(rt, null, loc);
  if (isFolder && rt.disk.has(there)) return done(rt, `${named(to)}: not a directory`, loc);
  if (isFolder && foldersOf(rt).has(there)) { if (inside(rt, there).length) return done(rt, `${named(to)}: directory not empty`, loc); rt.folders.delete(there); }
  const why = copyTree(rt, from, to);
  if (!why) remove(rt, own);
  return done(rt, why, loc);
}
/** A folder or a file that goes when the running actor ends. */
const temporary = (isFolder) => (rt) => {
  rt.temporary = (rt.temporary ?? 0) + 1;
  const path = `/tmp/eciton-${rt.temporary.toString(16).padStart(16, '0')}`, { current } = rt;
  foldersOf(rt);
  if (isFolder) rt.folders.add(path); else put(rt, path, '');
  (current.ends ??= []).push(() => remove(rt, path));
  return variant('Ok', path);
};
const noLinks = (rt, args, loc) => { throw new PLError('the disk of the simulator has no links', loc); };

export const FILES = {
  'files.is_missing': (rt, [error]) => isMissing(error),
  // After what is missing stands a path, which can end in anything.
  'files.is_denied': (rt, [error]) => !isMissing(error) && /: (permission denied|operation not permitted)$/.test(error),
  'files.delete_all': (rt, [path], loc) => {
    if (isLikelyAMistake(path)) return done(rt, `\`${path}\` is not deleted with everything in it, as this is more likely a mistake`, loc);
    foldersOf(rt);
    remove(rt, clean(path));
    return done(rt, null, loc);
  },
  'files.copy': copy,
  'files.copy_all': (rt, [from, to], loc) => done(rt, copyTree(rt, from, to), loc),
  'files.rename': rename,
  'files.write_atomic': (rt, [path, text], loc) => done(rt, put(rt, path, text), loc),
  'files.write_bytes_atomic': (rt, [path, data], loc) => done(rt, put(rt, path, data), loc),
  'files.temp_folder': temporary(true),
  'files.temp_file': temporary(false),
  'files.info': info,
  'files.link_info': info,
  'files.entries': (rt, [folder], loc) => {
    const own = clean(folder), is = foldersOf(rt).has(own);
    if (!is) return variant('Err', rt.disk.has(own) ? `${named(folder)} is no folder` : `there is no folder ${folder}`);
    return variant('Ok', inside(rt, own).map((name) => infoOf(rt, `${folder}${folder.endsWith('/') ? '' : '/'}${name}`, loc)));
  },
  'files.resolve': (rt, [path]) => { const own = clean(path), isThere = path && (rt.disk.has(own) || foldersOf(rt).has(own)); return isThere ? variant('Ok', own.startsWith('/') ? own : own === '.' ? '/' : `/${own}`) : variant('Err', `there is no file ${path}`); },
  'files.link': noLinks,
  'files.link_target': (rt, [path]) => variant('Err', missing(rt, path) && !foldersOf(rt).has(clean(path)) ? `there is no file ${path}` : `${named(path)} is no link`),
  'files.set_mode': (rt, args, loc) => { throw new PLError('files in the simulator belong to nobody, so they have no permissions', loc); },
  'files.read': (rt, [path]) => readText(rt, path, (s) => s),
  'files.lines': (rt, [path]) => readText(rt, path, (s) => { const all = s.split('\n').map((l) => l.replace(/\r$/, '')); if (all.at(-1) === '') all.pop(); return all; }),
  'files.read_bytes': (rt, [path], loc) => { const why = missing(rt, path); return ok(rt, why, why ? null : new Bytes(bytesOf(rt.disk.get(clean(path)))), loc); },
  'files.write': (rt, [path, text], loc) => done(rt, put(rt, path, text), loc),
  'files.write_bytes': (rt, [path, data], loc) => done(rt, put(rt, path, data), loc),
  'files.append': (rt, [path, text], loc) => done(rt, put(rt, path, joined(rt.disk.get(clean(path)), text)), loc),
  'files.exists': (rt, [path]) => rt.disk.has(clean(path)) || foldersOf(rt).has(clean(path)),
  'files.delete': (rt, [path], loc) => {
    const own = clean(path);
    if (rt.disk.delete(own)) { tell(rt, own); return done(rt, null, loc); }
    if (!foldersOf(rt).has(own)) return done(rt, `there is no file ${path}`, loc);
    if (inside(rt, own).length || own === '.' || own === '/') return done(rt, `${named(path)}: directory not empty`, loc);
    rt.folders.delete(own);
    tell(rt, own);
    return done(rt, null, loc);
  },
  'files.begin_watch': (rt, [path], loc) => {
    const own = clean(path), isFolder = foldersOf(rt).has(own);
    if (!path || (!isFolder && !rt.disk.has(own))) return variant('Err', `there is no file ${path}`);
    const w = { path, own, only: !isFolder, news: new Set(), owner: rt.current, waits: false, closed: false };
    (rt.current.ends ??= []).push(() => { w.closed = true; });
    return ok(rt, null, (rt.watched ??= []).push(w), loc);
  },
  'files.changed': (rt, [number]) => { const w = rt.watched[number - 1], all = [...w.news].sort(); w.news.clear(); return all; },
  'files.await': (rt, [number]) => { const w = rt.watched[number - 1]; w.waits = w.news.size === 0; if (!w.waits) rt.rouse(w.owner); },
  'files.list': (rt, [path], loc) => { const own = clean(path), is = foldersOf(rt).has(own); return ok(rt, is ? null : rt.disk.has(own) ? `${named(path)} is no folder` : `there is no folder ${path}`, is && inside(rt, own), loc); },
  'files.make_folder': (rt, [path], loc) => {
    for (let p = clean(path); !foldersOf(rt).has(p); p = parentOf(p)) { if (rt.disk.has(p)) return done(rt, `${named(p)} is no folder`, loc); rt.folders.add(p); tell(rt, p); }
    return done(rt, null, loc);
  },
  'files.attach': (rt, [path, access], loc) => {
    const own = clean(path);
    let why = foldersOf(rt).has(own) || access === READING ? missing(rt, path) : null;
    if (!why && access === WRITING) why = put(rt, path, '');
    else if (!why && !rt.disk.has(own)) why = put(rt, path, '');
    return ok(rt, why, why ? null : (rt.handles ??= []).push({ path, own, access, at: 0 }), loc);
  },
  // An actor that is over does not use its file any more, and there is nothing else to close.
  'files.own': () => undefined,
  'files.opener': (rt) => rt.current.ref ?? rt.current,
  'files.next_line': (rt, [number]) => {
    const file = handle(rt, number), all = bytesOf(rt.disk.get(file.own) ?? '');
    if (file.at >= all.length) return variant('Ok', NONE);
    const end = all.indexOf(10, file.at), line = all.slice(file.at, end === -1 ? undefined : end);
    const text = textOf(new Bytes(line));
    if (text === null) return variant('Err', `${named(file.path)} is no text in UTF-8`);
    file.at = end === -1 ? all.length : end + 1;
    return variant('Ok', variant('Some', text.replace(/\r$/, '')));
  },
  'files.next_bytes': (rt, [number, most]) => {
    if (most < 1) return variant('Err', `nobody can read ${most} bytes`);
    const file = handle(rt, number), part = bytesOf(rt.disk.get(file.own) ?? '').slice(file.at, file.at + Number(most));
    file.at += part.length;
    return variant('Ok', part.length ? variant('Some', new Bytes(part)) : NONE);
  },
  'files.put': (rt, [number, data], loc) => done(rt, write(rt, handle(rt, number), data.data), loc),
  'files.put_line': (rt, [number, line], loc) => done(rt, write(rt, handle(rt, number), bytesOf(`${line}\n`)), loc),
  'files.move': (rt, [number, position], loc) => { if (position < 0) return done(rt, `there is no position ${position} in a file`, loc); handle(rt, number).at = Number(position); return done(rt, null, loc); },
  'files.size': (rt, [number]) => variant('Ok', bytesOf(rt.disk.get(handle(rt, number).own) ?? '').length),
};
