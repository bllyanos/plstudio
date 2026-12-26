import { NONE, variant } from '../values.js';

/**
 * Topics in the simulator: every listener has a row of values. All nodes are in one simulation, so a topic of all
 * nodes is only one that does not ask where somebody is. Types are not known here, so nothing says that one name
 * is used with two of them.
 */
const MOST = 1000;

const own = (rt, topic) => {
  const isAcross = topic.fields.get('is_across');
  return `${isAcross ? 'all' : rt.nodes?.indexOf(rt.current?.node ?? rt.nodes[0]) ?? 0} ${topic.fields.get('name')}`;
};
/** Before a program joins, everything is on the first node. */
const listeners = (rt, topic) => { const all = rt.topics ??= new Map(), key = own(rt, topic); return all.get(key) ?? all.set(key, new Map()).get(key); };

export const TOPICS = {
  'topics.opener': (rt) => rt.current.ref ?? rt.current,
  'topics.begin': (rt, [topic]) => {
    const all = listeners(rt, topic), task = rt.current;
    all.set(task, { waiting: [], isTold: false });
    (task.ends ??= []).push(() => all.delete(task));
    return variant('Ok', NONE);
  },
  'topics.take': (rt, [topic]) => {
    const row = listeners(rt, topic).get(rt.current);
    if (row?.waiting.length) return variant('Some', row.waiting.shift());
    if (row) row.isTold = false;
    return NONE;
  },
  'topics.send': (rt, [value, topic]) => {
    for (const [task, row] of listeners(rt, topic)) {
      if (row.waiting.push(value) > MOST) row.waiting.shift();
      if (row.isTold) continue;
      row.isTold = true;
      task.mailbox.push({ value: variant('Ready'), asked: null, loc: null });
    }
  },
};
