import { Bytes, NONE, variant } from '../values.js';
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
/** Why there is no such file to read. */
const missing = (rt, path) => (!path ? `there is no file ${path}` : foldersOf(rt).has(clean(path)) ? `${path} is a folder` : rt.disk.has(clean(path)) ? null : `there is no file ${path}`);
function put(rt, path, data) {
  const own = clean(path);
  if (foldersOf(rt).has(own)) return `${path} is a folder`;
  if (!foldersOf(rt).has(parentOf(own))) return `there is no folder for ${path}`;
  if (own === NOWHERE) return null;
  let size = data.length ?? data.data.length;
  for (const [other, x] of rt.disk) if (other !== own) size += x.length ?? x.data.length;
  if (size > MOST) return `${path}: no space is left. The disk of the simulator has ${MOST / 1_000_000} MB`;
  rt.disk.set(own, data);
  return null;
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
const readText = (rt, path, make) => { const why = missing(rt, path); if (why) return variant('Err', why); const s = textOf(rt.disk.get(clean(path))); return s === null ? variant('Err', `${path} is no text in UTF-8`) : variant('Ok', make(s)); };

function write(rt, file, data) {
  if (file.access === READING) return `${file.path} can only be read`;
  const all = bytesOf(rt.disk.get(file.own) ?? '');
  const at = file.access === ADDING ? all.length : file.at;
  while (all.length < at) all.push(0);
  all.splice(at, data.length, ...data);
  if (file.access !== ADDING) file.at = at + data.length;
  return put(rt, file.path, new Bytes(all));
}
const handle = (rt, number) => rt.handles[number - 1];

export const FILES = {
  'files.read': (rt, [path]) => readText(rt, path, (s) => s),
  'files.lines': (rt, [path]) => readText(rt, path, (s) => { const all = s.split('\n').map((l) => l.replace(/\r$/, '')); if (all.at(-1) === '') all.pop(); return all; }),
  'files.read_bytes': (rt, [path], loc) => { const why = missing(rt, path); return ok(rt, why, why ? null : new Bytes(bytesOf(rt.disk.get(clean(path)))), loc); },
  'files.write': (rt, [path, text], loc) => done(rt, put(rt, path, text), loc),
  'files.write_bytes': (rt, [path, data], loc) => done(rt, put(rt, path, data), loc),
  'files.append': (rt, [path, text], loc) => done(rt, put(rt, path, joined(rt.disk.get(clean(path)), text)), loc),
  'files.exists': (rt, [path]) => rt.disk.has(clean(path)) || foldersOf(rt).has(clean(path)),
  'files.delete': (rt, [path], loc) => {
    const own = clean(path);
    if (rt.disk.delete(own)) return done(rt, null, loc);
    if (!foldersOf(rt).has(own)) return done(rt, `there is no file ${path}`, loc);
    if (inside(rt, own).length || own === '.' || own === '/') return done(rt, `${path}: directory not empty`, loc);
    rt.folders.delete(own);
    return done(rt, null, loc);
  },
  'files.list': (rt, [path], loc) => { const own = clean(path), is = foldersOf(rt).has(own); return ok(rt, is ? null : rt.disk.has(own) ? `${path} is no folder` : `there is no folder ${path}`, is && inside(rt, own), loc); },
  'files.make_folder': (rt, [path], loc) => {
    for (let p = clean(path); !foldersOf(rt).has(p); p = parentOf(p)) { if (rt.disk.has(p)) return done(rt, `${p} is no folder`, loc); rt.folders.add(p); }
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
    if (text === null) return variant('Err', `${file.path} is no text in UTF-8`);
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
