import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { asksKind } from '../public/js/core/schema.js';

/** `actors.as` tells which kind of actor an address leads to: `addressKind: as`. */
const cfg = (over = {}) => preset('aether', { concurrency: 'actors', actorAddress: 'registry', addressForm: 'call', onCrash: 'stop', protocols: 'shape', stdlibNames: 'modules', libraryCalls: 'function', nullSafety: 'option', addressKind: 'as', ...over });

const START = `protocol Hearer { cast Hear(text: String) }
registry guests: Guest
registry hearers: Hearer
server Guest() {
  cast Hear(text: String) { io.print("heard", text) }
  cast Leave() { stop }
}
server Lamp() {
  state on: Bool = false
  cast Leave() { stop }
}
server Room() {
  state left: Int = 0
  cast Join(who: Address<Guest>) { monitor who }
  cast Watch(who: Address<Lamp>) { monitor who }
  cast Down(who, reason) {
    match actors.as(who, Guest) {
      Some(guest) => io.print("a guest", guest == guests("ada"))
      None => io.print("no guest")
    }
  }
}
`;
const code = (text) => (cfg().matchArrow === 'thin' ? text.replaceAll('=>', '->') : text);
const works = (text, ...lines) => prints(cfg(), code(START + text), ...lines);
const wrong = (text, message, over) => fails(cfg(over), code(START + text), 'check', message);

test('whoever hears that an actor ended can ask what it was', () => {
  works(`let room = spawn Room()
let ada = guests("ada")
spawn Guest() as ada
let bob = spawn Guest()
let lamp = spawn Lamp()
room ! Join(ada)
room ! Join(bob)
room ! Watch(lamp)
ada ! Leave()
time.sleep(5)
lamp ! Leave()
time.sleep(5)
bob ! Leave()
time.sleep(5)`, 'a guest true', 'no guest', 'a guest false');
});

test('a protocol fits who keeps it, and a name nobody has is what its registry holds', () => {
  works(`let one = hearers("one")
io.print(actors.as(one, Guest), actors.as(one, Hearer), actors.as(guests("x"), Hearer))
spawn Guest() as one
match one |> actors.as(Guest) {
  Some(guest) => guest ! Hear("you")
  None => io.print("no guest")
}
time.sleep(5)`, 'None Some(hearers("one")) Some(guests("x"))', 'heard you');
});

test('it is checked', () => {
  wrong('io.print(actors.as(guests("x"), Int))', /needs the name of a server or a protocol/);
  wrong('io.print(actors.as(1, Guest))', /works on actors, not Int/);
  wrong('io.print(actors.as(guests("x"), Lamp))', /is never one of Lamp. It always leads to Guest/);
  wrong('io.print(actors.as(spawn Lamp(), Hearer))', /Lamp does not accept Hear/);
  fails(cfg({ addressKind: 'none' }), code(START + 'io.print(actors.as(guests("x"), Guest))'), 'link', /module `actors` has no `as`/);
});

test('every language that has it describes it', () => {
  let seen = 0;
  for (const base of configurations(400, 13)) {
    const c = { ...base, concurrency: 'actors', actorForm: 'server', stdlibNames: 'modules', protocol: 'checked', addressKind: 'as' };
    if (!asksKind(c)) continue;
    if (++seen % 40 === 0) assert.match(markdownSpec(c), /actors.as/);
  }
  assert.ok(seen > 100, String(seen));
});
