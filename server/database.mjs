import { DatabaseSync } from 'node:sqlite';

// Giữ giao diện truy vấn D1 để tái sử dụng API và giao dịch của game.
export function openDatabase(filename) {
  const sql = new DatabaseSync(filename, { timeout: 5000 });
  sql.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  function prepare(query, values = []) {
    const statement = sql.prepare(query);
    return {
      bind: (...args) => prepare(query, args),
      first(column) {
        const row = statement.get(...values);
        return column === undefined ? row ?? null : row?.[column] ?? null;
      },
      all() {
        const results = statement.all(...values);
        return { success: true, results, meta: metadata() };
      },
      run() {
        if (statement.columns().length) return this.all();
        const result = statement.run(...values);
        return { success: true, results: [], meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
      },
      raw: () => statement.all(...values).map(Object.values),
    };
  }
  function metadata() {
    return sql.prepare('SELECT changes() AS changes, last_insert_rowid() AS last_row_id').get();
  }
  function transaction(callback) {
    sql.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      sql.exec('COMMIT');
      return result;
    } catch (error) {
      sql.exec('ROLLBACK');
      throw error;
    }
  }
  return { sql, prepare, transaction, batch: rows => transaction(() => rows.map(row => row.run())), close: () => sql.close() };
}

export function installAuthentication(db) {
  db.sql.exec(`
    CREATE TABLE IF NOT EXISTS local_accounts (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'player' CHECK(role IN ('player','admin')),
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_sessions (
      token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES local_accounts(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS local_sessions_expiry ON local_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS local_claims (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_auth_limits (
      key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL
    );
  `);
}
