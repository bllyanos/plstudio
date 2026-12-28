import { NONE, tuple, variant } from '../values.js';
import { formParts } from './data.js';
import { encoded, isHost, plain, utf8 } from './wire.js';

/** Addresses and their parts. */

/** Letters like é and spaces go out as `%..`, and what is written so already stays. */
const escaped = (s) => utf8(s).map((b) => (b > 32 && b < 127 ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`)).join('');
class Wrong extends Error {}
const cut = (s, at) => (at === -1 ? [s, null] : [s.slice(0, at), s.slice(at + 1)]);

function split(text) {
  const found = /^([a-z][a-z\d+.-]*):\/\/(.*)$/is.exec(text);
  if (!found) throw new Wrong('an address starts with a scheme, like https://');
  const scheme = found[1].toLowerCase(), isWeb = ['http', 'https', 'ws', 'wss'].includes(scheme);
  const [before, fragment] = cut(found[2], found[2].indexOf('#'));
  const end = before.search(/[/?]/), [whole, target] = end === -1 ? [before, ''] : [before.slice(0, end), before.slice(end)];
  const [path, query] = cut(target, target.indexOf('?'));
  const at = whole.lastIndexOf('@'), user = at === -1 ? null : whole.slice(0, at), place = whole.slice(at + 1);
  if (user !== null && !/^[!-~]*$/.test(user) || /[@[\]\\"<>^`{|}]/.test(user ?? '')) throw new Wrong('the name or the password in this address has a character that has to be encoded');
  if (!isHost(place)) throw new Wrong(`\`${JSON.stringify(place).slice(1, -1)}\` is no name of a host`);
  const [, v6, name, digits = ''] = /^(?:\[(.*)\]|([^:]*))(?::(.*))?$/s.exec(place);
  const host = v6 ?? name;
  if (!host && (isWeb || digits || user !== null)) throw new Wrong('the address has no host');
  if (digits && !(/^\+?\d+$/.test(digits) && Number(digits) > 0 && Number(digits) < 65536)) throw new Wrong(`there is no port ${digits}`);
  return { scheme, user, host: host.toLowerCase(), port: digits ? String(Number(digits)) : null, path: !path && isWeb ? '/' : escaped(path), query: query === null ? null : escaped(query), fragment: fragment === null ? null : escaped(fragment) };
}

/** Where a link leads that has no host, from a page with this path and query. */
function targetOf(page, to) {
  const here = page.split('?')[0];
  const target = !to ? page : to[0] === '/' ? to : to[0] === '?' ? here + to : `${here.slice(0, Math.max(0, here.lastIndexOf('/')))}/${to}`;
  const mark = target.indexOf('?'), [path, query] = mark === -1 ? [target, ''] : [target.slice(0, mark), target.slice(mark)];
  const parts = [], all = path.split('/').slice(1);
  for (const [i, part] of all.entries()) {
    if (part === '..') parts.pop();
    if (part !== '.' && part !== '..') parts.push(part);
    else if (i === all.length - 1) parts.push('');
  }
  return `/${parts.join('/')}${query}`;
}
const written = (p) => `${p.scheme}://${p.user === null ? '' : `${p.user}@`}${p.host.includes(':') ? `[${p.host}]` : p.host}${p.port ? `:${p.port}` : ''}`;
function join(page, link) {
  const base = split(page);
  const whole = (s) => { const p = split(s); return `${written(p)}${p.path}${p.query === null ? '' : `?${p.query}`}${p.fragment === null ? '' : `#${p.fragment}`}`; };
  if (link.split(/[/?#]/)[0].includes(':')) return whole(link);
  if (link.startsWith('//')) return whole(`${base.scheme}:${link}`);
  const mark = link.indexOf('#'), [to, fragment] = mark === -1 ? [link, ''] : [link.slice(0, mark), link.slice(mark)];
  return whole(written(base) + targetOf(base.path + (base.query === null ? '' : `?${base.query}`), to) + fragment);
}
const careful = (make) => { try { return variant('Ok', make()); } catch (e) { if (e instanceof Wrong) return variant('Err', e.message); throw e; } };

export const URLS = {
  'urls.split': (rt, [text]) => careful(() => { const p = split(text); return [p.scheme, p.user, p.host, p.port, p.path, p.query, p.fragment].map((x) => (x === null ? NONE : variant('Some', x))); }),
  'urls.join': (rt, [page, link]) => careful(() => join(page, link)),
  'urls.pairs': (rt, [query]) => { const all = formParts(query); return all ? variant('Ok', all.map((pair) => tuple(pair))) : variant('Err', 'this is no form as browsers send it'); },
  'urls.encode': (rt, [text]) => encoded(text),
  'urls.decode': (rt, [text]) => plain(text),
};
