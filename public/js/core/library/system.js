import { PLError } from '../errors.js';
import { NONE, dict, variant } from '../values.js';
import { TCP, both } from './net.js';

/** What a program asks its system for, and what only a real one can do. */

const cannot = (why) => (rt, args, loc) => { throw new PLError(why, loc); };
const all = (module, names, fn) => Object.fromEntries(names.split(' ').map((name) => [`${module}.${name}`, fn]));

const noPrograms = 'the simulator cannot start other programs';
const noPackets = 'the simulator has no network, so nobody can send or receive packets';
const refused = (rt, [command]) => variant('Err', `cannot run ${command.fields.get('program')}: ${noPrograms}`);

export const SYSTEM = {
  // There is one output here, for what goes wrong too.
  'io.print_error': (rt, [text]) => rt.write(`${text}\n`),
  'args.program': () => '',
  'system.environment': (rt) => dict([], rt.how),
  'system.current_folder': () => '/',
  'system.host_name': () => 'simulator',
  'system.cores': () => 1,
  'system.process_id': () => 1,
  'processes.attach': refused,
  'processes.launch': refused,
  ...all('processes', 'hand_over own next_heard signal id take_input push', cannot(noPrograms)),
  ...all('udp', 'bind own await port_of next_packet send watch with_receipt tell_end leave', cannot(noPackets)),
  'processes.opener': both.opener,
  'processes.with_receipt': both.with_receipt,
  'processes.watch': TCP['tcp.watch'],
  // Nobody sits at this one.
  'terminal.is_there': () => false,
  'terminal.size': () => NONE,
  'terminal.read_hidden': (rt, [question]) => { rt.write(question); return variant('Err', 'nobody typed anything'); },
  'terminal.take': () => variant('Err', 'there is no terminal here'),
  'terminal.release': () => undefined, // nobody took it
  ...all('terminal', 'read is_resized await watch', cannot('there is no terminal here')),
  'udp.exchange': () => variant('Err', noPackets),
  'dns.addresses': (rt, [host]) => (host.toLowerCase() === 'localhost' ? variant('Ok', ['127.0.0.1']) : variant('Err', 'the simulator has no network, so it only knows `localhost`')),
  ...all('archives', 'pack unpack zip unzip tar untar', cannot('the simulator does not pack or unpack archives')),
};
