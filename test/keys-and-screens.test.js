import test from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';
import { run } from '../public/js/core/engine.js';
import { normalizeConfig } from '../public/js/core/schema.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';

/** Keys of other systems, terminals, files that change, and what can be repeated. */
const cfg = normalizeConfig({ ...LIBRARY_DESIGN, services: 'built' });
const says = (imports, body, wanted, before = '') => {
  const { error, output } = run(`${imports.split(' ').map((m) => `import ${m}`).join('\n')}\n\n${before}\nfn main() do\n${body.split('\n').map((l) => `  ${l}`).join('\n')}\nend\n`, cfg);
  assert.equal(error, null, error?.message);
  if (wanted) assert.deepEqual(output, wanted);
  return output;
};
const text = (s) => JSON.stringify(s);
const pem = { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } };

test('RSA and ECDSA fit to those of somebody else', () => {
  const rsa = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048, ...pem }), ec = nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'P-256', ...pem });
  const data = Buffer.from('tea'), raw = { dsaEncoding: 'ieee-p1363' };
  const [one, two] = [nodeCrypto.sign('sha256', data, rsa.privateKey), nodeCrypto.sign('sha256', data, { key: ec.privateKey, ...raw })];
  const hex = (b) => `results.unwrap(bytes.from_hex("${b.toString('hex')}"))`;
  const out = says('bytes crypto io results', [
    `io.print(crypto.sign_rsa(${text(rsa.privateKey)}, b"tea") |> results.unwrap |> bytes.to_hex)`,
    `io.print(crypto.sign_ecdsa(${text(ec.privateKey)}, b"tea") |> results.unwrap |> bytes.to_hex)`,
    `io.print(crypto.is_signed_rsa(${text(rsa.publicKey)}, b"tea", ${hex(one)}), crypto.is_signed_rsa(${text(rsa.publicKey)}, b"tee", ${hex(one)}), crypto.is_signed_rsa(${text(ec.publicKey)}, b"tea", ${hex(one)}))`,
    `io.print(crypto.is_signed_ecdsa(${text(ec.publicKey)}, b"tea", ${hex(two)}), crypto.is_signed_ecdsa(${text(ec.publicKey)}, b"tee", ${hex(two)}), crypto.is_signed_ecdsa(${text(rsa.publicKey)}, b"tea", ${hex(two)}))`,
    'io.print(crypto.sign_rsa("tea", b""))',
  ].join('\n'));
  assert.equal(out[0], one.toString('hex'), 'there is one right signature');
  assert.ok(nodeCrypto.verify('sha256', data, { key: ec.publicKey, ...raw }, Buffer.from(out[1], 'hex')));
  assert.deepEqual(out.slice(2, 4), ['true false false', 'true false false']);
  assert.match(out[4], /^Err\("a key in the PEM format begins with/);
});

test('SHA-1 is right for every length around a block', () => {
  const sizes = [0, 1, 54, 55, 56, 63, 64, 65, 119, 120, 200], key = Buffer.alloc(70, 'k'), of = (n) => Buffer.alloc(n, 'a');
  says('bytes crypto io strings', `for n in [${sizes.join(', ')}] do
  data = strings.bytes(strings.repeat("a", n))
  io.print(bytes.to_hex(crypto.sha1(data)), bytes.to_hex(crypto.hmac_sha1(strings.bytes(strings.repeat("k", 70)), data)))
end`, sizes.map((n) => `${nodeCrypto.createHash('sha1').update(of(n)).digest('hex')} ${nodeCrypto.createHmac('sha1', key).update(of(n)).digest('hex')}`));
});

test('texts have a width, and one way to be written', () => {
  says('io strings', `for text in ["tea", "お茶", "e\\u{301}", "👍🏽", "👩\\u{200d}👩\\u{200d}👧!", "❤\\u{fe0f}", "a\\tb", ""] do
  io.print(strings.width(text), strings.take_width(text, 3) == text, strings.length(strings.normalize(text)))
end
io.print(strings.take_width("お茶です", 5), strings.take_width("👩\\u{200d}👩", 1) == "", strings.take_width("tea", -1) == "", strings.normalize("e\\u{301}") == "é")`,
  ['3 true 3', '4 false 2', '1 true 1', '2 true 2', '3 true 6', '2 true 2', '2 true 3', '0 true 0', 'お茶 true true true']);
});

test('nobody sits at the terminal of the simulator', () => {
  says('io terminal', `io.print(terminal.is_terminal(), terminal.size(), terminal.read_secret("Password: "))
io.print(terminal.run(t -> spawn App(t)))`, ['false None Err("nobody typed anything")', 'Err("there is no terminal here")'].map((l, i) => (i ? l : `Password: ${l}`)), `actor App(terminal: Address[Terminal]) do
  on Key(_: Key), do: None
  on Pasted(_: String), do: None
  on Mouse(_: Mouse), do: None
  on Resized(_: Size), do: None
end`);
});

test('changes in a folder are told', () => {
  says('files io results time', `results.unwrap(files.make_folder("/notes/old"))
watch = results.unwrap(files.watch("/notes", path -> io.print(path)))
results.unwrap(files.write("/notes/a", "1"))
results.unwrap(files.append("/notes/a", "2"))
results.unwrap(files.write("/elsewhere", "1"))
time.sleep(100)
io.print("then")
results.unwrap(files.rename("/notes/a", "/notes/old/b"))
time.sleep(100)
io.print("and")
cast Close on watch
time.sleep(10)
results.unwrap(files.delete("/notes/old/b"))
time.sleep(100)
io.print(files.watch("/nothing", _ -> None))`, ['/notes/a', 'then', '/notes/a', '/notes/old/b', 'and', 'Err("there is no file /nothing")']);
});

test('what failed is tried again, and what comes by chance can come again', () => {
  says('io random tasks', `io.print(tasks.retry(3, 1, () -> Err("closed")), tasks.retry(3, 1, () -> Ok(1)))
n, seed = random.next_int(random.seed(1), 1, 100)
io.print(n, random.next_shuffle(seed, [1, 2, 3, 4])[0] == random.next_shuffle(seed, [1, 2, 3, 4])[0])`, ['Err("closed") Ok(1)', '40 true']);
});

test('a function without a name can send a message', () => {
  says('io time', `count = spawn Count()
ask = (f) -> f()
ask(() -> cast Add(1) on count)
ask(() -> count ! Add(2))
ask(() -> cast Add(4) on count after 5)
io.print(call Get on count)
time.sleep(10)
io.print(call Get on count)`, ['3', '7'], `actor Count do
  state n: Int = 0
  on Add(by: Int), do: next with (n: n + by)
  on Get Int, do: n
end`);
});
