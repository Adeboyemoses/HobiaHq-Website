// In-memory D1 stand-in backed by node:sqlite, with every migration applied in order.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));

class Statement {
  constructor(db, sql, args = []) {
    this.db = db;
    this.sql = sql;
    this.args = args;
  }
  bind(...args) {
    return new Statement(this.db, this.sql, args);
  }
  // Single execution path shared by first/all/run/batch: {results, success, meta}.
  _exec() {
    const stmt = this.db.prepare(this.sql);
    if (stmt.columns().length > 0) {
      const results = stmt.all(...this.args).map((r) => ({ ...r }));
      return { results, success: true, meta: {} };
    }
    const { changes } = stmt.run(...this.args);
    return { results: [], success: true, meta: { changes: Number(changes) } };
  }
  async first(col) {
    const row = this._exec().results[0] ?? null;
    if (col === undefined || row === null) return row;
    return row[col] ?? null;
  }
  async all() {
    return this._exec();
  }
  async run() {
    return this._exec();
  }
}

export function createD1() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS_DIR).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
  }
  let queue = Promise.resolve();
  return {
    prepare: (sql) => new Statement(sqlite, sql),
    // Serialised like real D1: concurrent batch() calls never interleave transactions.
    batch(stmts) {
      const job = queue.then(() => {
        sqlite.exec('BEGIN');
        try {
          const out = stmts.map((s) => s._exec());
          sqlite.exec('COMMIT');
          return out;
        } catch (e) {
          sqlite.exec('ROLLBACK');
          throw e;
        }
      });
      queue = job.catch(() => {});
      return job;
    },
    async exec(sql) {
      sqlite.exec(sql);
    },
  };
}
