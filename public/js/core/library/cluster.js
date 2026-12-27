import { PLError } from '../errors.js';
import { NONE, variant } from '../values.js';
import { made } from './data.js';

/**
 * A cluster in the simulator: `cluster.join` starts the program two more times, as if it ran on three machines. All
 * nodes are in one simulation, so there is no net to go wrong, and nodes see each other as soon as they have joined.
 * A task knows its node, and whatever it starts is there too. A node is gone when its `main` is over.
 */
const COPIES = 3;

const shown = (rt, node) => made(rt, 'cluster', 'Node', { name: node.name, id: node.id });
const known = (rt) => rt.nodes.filter((n) => n.joined);
/** The node of whoever runs. Before a program joins, everything is on the first one. */
const here = (rt) => rt.current?.node ?? rt.nodes?.[0] ?? null;
/** The server in every node that tells others about nodes. */
function changed(rt) {
  for (const { hub } of known(rt)) if (hub && !hub.done) hub.mailbox.push({ value: variant('Changed'), asked: null, loc: null });
}

export const CLUSTER = {
  'cluster.begin': (rt, [settings], loc) => {
    const at = (name) => settings.fields.get(name);
    if ([...at('secret')].length < 16) return variant('Err', '`secret` needs at least 16 letters, as `openssl rand -hex 32` makes them');
    if (!rt.nodes) {
      rt.nodes = Array.from({ length: COPIES }, (_, i) => ({ name: `node-${i + 1}`, id: `${i + 1}`.repeat(8), joined: false, hub: null }));
      for (const task of rt.tasks) task.node = rt.nodes[0];
      for (const node of rt.nodes.slice(1)) {
        const main = rt.startMain(node);
        (main.ends ??= []).push(() => leave(rt, node));
      }
    }
    const node = here(rt);
    if (node.joined) return variant('Err', 'this program belongs to a cluster already');
    if (at('name')) node.name = `${at('name')}-${rt.nodes.indexOf(node) + 1}`;
    node.joined = true;
    node.observes = at('observer');
    changed(rt);
    return variant('Ok', undefined);
  },
  // Others may have come before it was there.
  'cluster.become_hub': (rt) => { here(rt).hub = rt.current; changed(rt); },
  'cluster.hub': (rt) => { const hub = rt.nodes && here(rt).hub; return hub && !hub.done ? variant('Some', hub.ref) : NONE; },
  // They have found each other already.
  'cluster.seek': () => undefined,
  'cluster.addresses': (rt, [host], loc) => {
    const [, name, port] = /^(.+):(\d+)$/.exec(host) ?? [];
    if (!name) throw new PLError(`an address looks like "chat:7000", not ${JSON.stringify(host)}`, loc);
    return variant('Ok', rt.nodes.map((_, i) => `10.0.0.${i + 1}:${port}`));
  },
  'cluster.all_nodes': (rt) => {
    const own = rt.nodes && here(rt);
    return own?.joined ? [own, ...known(rt).filter((n) => n !== own && !n.observes)].map((n) => shown(rt, n)) : [];
  },
  'cluster.is_heard': (rt, [name]) => rt.topics?.get(`all ${name}`)?.size > 0,
  // What `cluster.watch_reports` tells. There is no memory here to count, and nothing is busy.
  'cluster.numbers': (rt) => {
    const node = here(rt), kinds = new Map();
    for (const task of rt.tasks) {
      if (task.node !== node) continue;
      const name = task.name;
      const kind = kinds.get(name) ?? kinds.set(name, { name, alive: 0, started: 0, crashed: 0, handled: 0, busy: 0, waiting: 0, longest: 0, memory: 0, largest: 0 }).get(name);
      kind.started += 1;
      if (task.done) continue;
      kind.alive += 1;
      kind.waiting += task.mailbox?.length ?? 0;
      kind.longest = Math.max(kind.longest, task.mailbox?.length ?? 0);
    }
    return JSON.stringify({
      node: { name: node.name, id: node.id }, name: 'main', pid: rt.nodes.indexOf(node) + 1, uptime: Math.round(rt.clock * 1e6), cpu: 0, memory: 0, threads: 1, ready: 0, connections: 0, refused: 0,
      requests: [], bounds: [], errors: 0, crashes: [], kinds: [...kinds.values()],
      nodes: known(rt).filter((n) => n !== node).map((n) => ({ name: n.name, latency: 0, sent: 0, received: 0, unsent: 0 })),
    });
  },
  'cluster.home': (rt, [address], loc) => {
    const task = rt.find(address, loc);
    return task && !task.done && task.node?.joined ? variant('Some', shown(rt, task.node)) : NONE;
  },
};

/** The program of a node is over, and everything in it with it. */
function leave(rt, node) {
  node.joined = false;
  const gone = rt.tasks.filter((t) => t.node === node);
  for (const task of gone) if (!task.done) rt.retire(task, 'its node is gone');
  for (const task of gone) rt.announce(task);
  changed(rt);
}
