// Writes the specification and the blueprint of a saved design into a folder:
//   npm run export -- Tetramorium ../tetramorium-lang
// PL Studio does not have to run. The database is only read.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizeConfig } from '../public/js/core/schema.js';
import { jsonBlueprint, markdownSpec } from '../public/js/core/spec.js';

const [name, folder] = process.argv.slice(2);
if (!name || !folder) {
  console.error('usage: npm run export -- <name of the design> <folder>');
  process.exit(2);
}
const file = process.env.PLSTUDIO_DB ?? path.join(import.meta.dirname, '../data/plstudio.db');
const db = new DatabaseSync(file, { readOnly: true });
const found = db.prepare('SELECT * FROM languages WHERE name = ?').all(name);
if (found.length !== 1) {
  console.error(`${found.length || 'no'} designs are called ${name}`);
  process.exit(1);
}
const cfg = normalizeConfig(JSON.parse(found[0].config));
const slug = name.toLowerCase();
for (const [file, text] of [[`${slug}-spec.md`, markdownSpec(cfg)], [`${slug}-blueprint.json`, jsonBlueprint(cfg)]]) {
  const to = path.join(folder, file);
  const old = fs.existsSync(to) ? fs.readFileSync(to, 'utf8') : null;
  if (old !== text) fs.writeFileSync(to, text);
  console.log(old === text ? 'the same  ' : 'written   ', to);
}
