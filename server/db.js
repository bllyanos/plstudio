import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const REVISIONS_KEPT = 50;

/** Each entry runs once, in order. Append; never edit an entry that has shipped. */
const MIGRATIONS = [
  `CREATE TABLE languages (
     id         TEXT PRIMARY KEY,
     name       TEXT NOT NULL,
     ext        TEXT NOT NULL,
     config     TEXT NOT NULL CHECK (json_valid(config)),
     code       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(code)),
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   ) STRICT;
   CREATE INDEX languages_updated ON languages (updated_at DESC);

   CREATE TABLE revisions (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     language_id TEXT NOT NULL REFERENCES languages (id) ON DELETE CASCADE,
     config      TEXT NOT NULL,
     code        TEXT NOT NULL,
     created_at  TEXT NOT NULL
   ) STRICT;
   CREATE INDEX revisions_language ON revisions (language_id, id DESC);

   CREATE TABLE workspace (
     id         INTEGER PRIMARY KEY CHECK (id = 1),
     state      TEXT NOT NULL CHECK (json_valid(state)),
     updated_at TEXT NOT NULL
   ) STRICT;`,
];

export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');

  const transaction = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };

  const version = db.prepare('PRAGMA user_version').get().user_version;
  MIGRATIONS.slice(version).forEach((sql, i) => transaction(() => {
    db.exec(sql);
    db.exec(`PRAGMA user_version = ${version + i + 1}`);
  }));

  const q = {
    list: db.prepare(`SELECT l.*, (SELECT count(*) FROM revisions r WHERE r.language_id = l.id) AS revisions FROM languages l ORDER BY updated_at DESC, name`),
    get: db.prepare('SELECT l.*, (SELECT count(*) FROM revisions r WHERE r.language_id = l.id) AS revisions FROM languages l WHERE id = ?'),
    insert: db.prepare('INSERT INTO languages (id, name, ext, config, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    update: db.prepare('UPDATE languages SET name = ?, ext = ?, config = ?, code = ?, updated_at = ? WHERE id = ?'),
    remove: db.prepare('DELETE FROM languages WHERE id = ?'),
    addRevision: db.prepare('INSERT INTO revisions (language_id, config, code, created_at) VALUES (?, ?, ?, ?)'),
    prune: db.prepare('DELETE FROM revisions WHERE language_id = ? AND id NOT IN (SELECT id FROM revisions WHERE language_id = ? ORDER BY id DESC LIMIT ?)'),
    revisions: db.prepare('SELECT id, config, code, created_at FROM revisions WHERE language_id = ? ORDER BY id DESC'),
    workspace: db.prepare('SELECT state FROM workspace WHERE id = 1'),
    setWorkspace: db.prepare('INSERT INTO workspace (id, state, updated_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at'),
  };

  const language = (row) => row && {
    id: row.id, name: row.name, ext: row.ext, config: JSON.parse(row.config), code: JSON.parse(row.code),
    revisions: row.revisions, createdAt: row.created_at, updatedAt: row.updated_at,
  };
  const now = () => new Date().toISOString();

  return {
    list: () => q.list.all().map(language),
    get: (id) => language(q.get.get(id)) ?? null,

    create({ config, code }) {
      const id = randomUUID(), at = now();
      const c = JSON.stringify(config), s = JSON.stringify(code);
      transaction(() => {
        q.insert.run(id, config.name, config.ext, c, s, at, at);
        q.addRevision.run(id, c, s, at);
      });
      return this.get(id);
    },

    /** Saving an unchanged design keeps the history clean: no new revision. */
    update(id, { config, code }) {
      const row = q.get.get(id);
      if (!row) return null;
      const c = JSON.stringify(config), s = JSON.stringify(code);
      if (row.config !== c || row.code !== s) {
        const at = now();
        transaction(() => {
          q.update.run(config.name, config.ext, c, s, at, id);
          q.addRevision.run(id, c, s, at);
          q.prune.run(id, id, REVISIONS_KEPT);
        });
      }
      return this.get(id);
    },

    remove: (id) => q.remove.run(id).changes > 0,
    revisions: (id) => q.revisions.all(id).map((r) => ({ id: r.id, config: JSON.parse(r.config), code: JSON.parse(r.code), createdAt: r.created_at })),
    workspace: () => { const row = q.workspace.get(); return row ? JSON.parse(row.state) : null; },
    setWorkspace: (state) => { q.setWorkspace.run(JSON.stringify(state), now()); },
    close: () => db.close(),
  };
}
