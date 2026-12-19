import { PgPool } from './postgres.js';
import { EMPTY, hydrateState, JsonStore } from './store.js';

export const MIGRATIONS = [
  {
    id: 1,
    name: 'platform_state',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id integer PRIMARY KEY,
        name text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS platform_state (
        id integer PRIMARY KEY DEFAULT 1,
        schema_version integer NOT NULL,
        data jsonb NOT NULL,
        version bigint NOT NULL DEFAULT 0
      );
    `
  },
  {
    id: 2,
    name: 'lookup_indexes',
    sql: `
      CREATE INDEX IF NOT EXISTS platform_state_users_gin ON platform_state USING gin ((data->'users'));
      CREATE INDEX IF NOT EXISTS platform_state_packs_gin ON platform_state USING gin ((data->'packs'));
      CREATE INDEX IF NOT EXISTS platform_state_diagnostics_gin ON platform_state USING gin ((data->'fingerprints'));
    `
  }
];

export class PostgresStore {
  constructor(databaseUrl) {
    this.pool = new PgPool(databaseUrl);
    this.data = null;
    this.version = -1;
  }

  async init() {
    await this.pool.query(MIGRATIONS[0].sql);
    for (const migration of MIGRATIONS) {
      const applied = await this.pool.query('SELECT id FROM schema_migrations WHERE id = $1', [migration.id]);
      if (!applied.rows.length) {
        if (migration.id !== 1) await this.pool.query(migration.sql);
        await this.pool.query('INSERT INTO schema_migrations(id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [migration.id, migration.name]);
      }
    }
    await this.pool.query('INSERT INTO platform_state(id, schema_version, data, version) VALUES (1, 3, $1::jsonb, 0) ON CONFLICT (id) DO NOTHING', [JSON.stringify(EMPTY)]);
    await this.refresh();
  }

  async refresh() {
    // A single statement observes one committed version and skips the JSONB payload on cache hits.
    const known = this.version;
    const { rows: [row] } = await this.pool.query(
      'SELECT version, CASE WHEN version > $1 THEN data END AS data FROM platform_state WHERE id = 1', [known]
    );
    const version = Number(row?.version);
    if (!Number.isSafeInteger(version) || version < known) throw new Error('Missing or regressed platform state');
    // A later refresh or write may already have completed while this query was in flight.
    if (version > this.version) {
      this.data = hydrateState(row.data);
      this.version = version;
    }
  }

  snapshot() {
    return structuredClone(this.data);
  }

  async mutate(fn) {
    const committed = await this.pool.transaction(async (connection) => {
      const locked = await connection.query('SELECT data, version FROM platform_state WHERE id = 1 FOR UPDATE');
      const version = Number(locked.rows[0]?.version);
      if (!Number.isSafeInteger(version + 1) || version < this.version) throw new Error('Missing or regressed platform state');
      const draft = hydrateState(locked.rows[0].data);
      const result = await fn(draft);
      await connection.query('UPDATE platform_state SET data = $1::jsonb, version = $2, schema_version = 3 WHERE id = 1', [JSON.stringify(draft), version + 1]);
      return { draft, version: version + 1, result };
    });
    if (committed.version > this.version) {
      this.data = committed.draft;
      this.version = committed.version;
    }
    return committed.result;
  }

  async ready() {
    try {
      await this.pool.query('SELECT 1');
      return { ok: true, driver: 'postgres', version: this.version };
    } catch (error) {
      return { ok: false, driver: 'postgres', error: error.message };
    }
  }

  async end() {
    await this.pool.end();
  }
}

export async function createStore({ dataDir, databaseUrl }) {
  if (!databaseUrl) {
    const path = await import('node:path');
    const store = new JsonStore(path.join(dataDir, 'state', 'database.json'));
    await store.init();
    store.ready = async () => ({ ok: true, driver: 'json' });
    return store;
  }
  const store = new PostgresStore(databaseUrl);
  await store.init();
  return store;
}

export async function migrateJsonToPostgres(jsonPath, databaseUrl) {
  const { readFile } = await import('node:fs/promises');
  const store = new PostgresStore(databaseUrl);
  await store.init();
  const data = JSON.parse(await readFile(jsonPath, 'utf8'));
  await store.pool.query('INSERT INTO platform_state(id, schema_version, data, version) VALUES (1, 3, $1::jsonb, 1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, version = platform_state.version + 1', [JSON.stringify(data)]);
  await store.end();
  return { migrated: true };
}
