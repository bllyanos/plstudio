import { PLError } from '../errors.js';
import { variant } from '../values.js';

/** Clocks of other places. The browser knows the time zones. */

const DAY = 86_400_000;
const formats = new Map();
function clockOf(name) {
  if (!formats.has(name)) formats.set(name, new Intl.DateTimeFormat('en-US', { timeZone: name, hourCycle: 'h23', era: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  return formats.get(name);
}
/** A date as a moment in UTC, also for years below 100. */
const utc = (year, month, day, hour = 0, minute = 0, second = 0, ms = 0) => { const d = new Date(0); d.setUTCFullYear(year, month - 1, day); d.setUTCHours(hour, minute, second, ms); return d.getTime(); };

/** How far the clocks are ahead of UTC at a moment. */
function offset(moment, name) {
  const at = Math.floor(Number(moment) / 1000) * 1000;
  const p = Object.fromEntries(clockOf(name).formatToParts(at).map((x) => [x.type, x.value]));
  const year = p.era === 'BC' ? 1 - Number(p.year) : Number(p.year);
  return utc(year, ...['month', 'day', 'hour', 'minute', 'second'].map((k) => Number(p[k]))) - at;
}
/** The moment when clocks show this. Of two the first one counts, and one that is skipped is as much later. */
function shownAt(shown, name) {
  const [before, after] = [shown - DAY, shown + DAY].map((t) => offset(t, name));
  const fits = [before, after].map((o) => shown - o).filter((t) => shown - offset(t, name) === t);
  return fits.length ? Math.min(...fits) : shown - before;
}
function iso(moment, name) {
  const minutes = Math.trunc(offset(moment, name) / 60_000), size = Math.abs(minutes);
  const two = (n) => String(n).padStart(2, '0');
  return new Date(Number(moment) + minutes * 60_000).toISOString().replace('Z', `${minutes < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}`);
}
function isZone(name) {
  if (!/^[A-Z][A-Za-z]*(\/[A-Za-z_/+\-\d]+)?$/.test(name) || (!name.includes('/') && name !== 'UTC')) return false;
  try { clockOf(name); return true; } catch { return false; }
}
const nameOf = (zone) => zone.fields.get('name');

export const timeNatives = (made) => ({
  // The clock of the simulator always jumps to the next timer when all wait, so in a test this only notes that somebody asked for it.
  'time.pause': (rt, args, loc) => { if (!rt.isTest) throw new PLError('`time.pause` only works in tests', loc); rt.isPaused = true; },
  'time.zone': (rt, [name], loc) => (isZone(name) ? variant('Ok', made(rt, 'time', 'Zone', { name }, loc)) : variant('Err', `there is no time zone \`${name}\`. They are called like \`Asia/Jakarta\``)),
  'time.local_name': () => { const { timeZone } = new Intl.DateTimeFormat().resolvedOptions(); return isZone(timeZone) ? timeZone : 'UTC'; },
  'time.offset': (rt, [moment, zone]) => offset(moment, nameOf(zone)),
  'time.in_zone': (rt, [shown, zone]) => shownAt(Number(shown), nameOf(zone)),
  'time.iso_in_zone': (rt, [moment, zone]) => iso(moment, nameOf(zone)),
  'time.date/1': (rt, [moment], loc) => {
    const d = new Date(Number(moment));
    return made(rt, 'time', 'Date', { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), millisecond: d.getUTCMilliseconds() }, loc);
  },
  'time.moment/1': (rt, [date]) => utc(...[...date.fields.values()].map(Number)),
});
