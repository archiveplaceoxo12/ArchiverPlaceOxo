import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { AppError } from '../middleware/errorHandler.ts';

let pool: Pool | null = null;
let migrationPromise: Promise<void> | null = null;
let schemaInitialized = false;

function stripAccidentalWrapping(raw: string): string {
  let s = raw.trim();
  if (/^psql\s+/i.test(s)) {
    s = s.replace(/^psql\s+/i, '').trim();
  }
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

export function isDatabaseConfigured(): boolean {
  const raw = process.env.DATABASE_URL;
  if (!raw) return false;
  const cleaned = stripAccidentalWrapping(raw);
  return Boolean(cleaned && /^postgres(ql)?:\/\//i.test(cleaned));
}

function getPool(): Pool {
  const raw = process.env.DATABASE_URL;
  const connStr = raw ? stripAccidentalWrapping(raw) : '';
  if (!connStr || !/^postgres(ql)?:\/\//i.test(connStr)) {
    throw new AppError(
      503,
      'PERSISTENCE_REQUIRED',
      'Persistent Neon PostgreSQL storage (DATABASE_URL) is not configured on the server.',
    );
  }

  if (!pool) {
    const isLocal =
      connStr.includes('localhost') ||
      connStr.includes('127.0.0.1');

    pool = new Pool({
      connectionString: connStr,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
      ssl: isLocal ? undefined : { rejectUnauthorized: true },
    });

    pool.on('error', (err) => {
      console.error('PostgreSQL pool error:', err instanceof Error ? err.message : 'Unknown error');
    });
  }

  return pool;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS apo_schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS apo_customers (
  id BIGSERIAL PRIMARY KEY,
  customer_id TEXT NOT NULL UNIQUE,
  access_code_hash TEXT NOT NULL,
  contact_phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS apo_orders (
  id UUID PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,
  customer_id TEXT REFERENCES apo_customers(customer_id),
  service_type TEXT NOT NULL CHECK (service_type IN ('INSTANT_LIKES','GUILD_GLORY')),
  target_id TEXT NOT NULL,
  region TEXT NOT NULL,
  retail_price_bdt NUMERIC(10,2) NOT NULL CHECK (retail_price_bdt > 0),
  wallet_method TEXT CHECK (wallet_method IN ('BKASH','NAGAD','UPAY')),
  receiving_number TEXT,
  sender_number TEXT,
  trx_id TEXT,
  customer_note TEXT,
  rejection_reason TEXT,
  pending_access_code_enc TEXT,
  payment_status TEXT NOT NULL DEFAULT 'AWAITING_PAYMENT',
  provider_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED',
  provider_order_id TEXT,
  provider_request_id TEXT,
  supplier_cost NUMERIC(12,4),
  supplier_currency TEXT,
  payment_submitted_at TIMESTAMPTZ,
  payment_verified_at TIMESTAMPTZ,
  payment_verified_by TEXT,
  provider_submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  error_code TEXT,
  error_message_safe TEXT,
  submission_lock TEXT,
  CHECK (trx_id IS NULL OR LENGTH(TRIM(trx_id)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS apo_unique_wallet_trx
ON apo_orders(wallet_method, UPPER(TRIM(trx_id)))
WHERE trx_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS apo_orders_customer_id_idx
ON apo_orders(customer_id);

CREATE INDEX IF NOT EXISTS apo_orders_status_idx
ON apo_orders(payment_status, provider_status);

CREATE INDEX IF NOT EXISTS apo_orders_submitted_at_idx
ON apo_orders(payment_submitted_at DESC);

CREATE INDEX IF NOT EXISTS apo_orders_provider_order_id_idx
ON apo_orders(provider_order_id)
WHERE provider_order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS apo_order_access_tokens (
  id BIGSERIAL PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES apo_orders(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS apo_owner_audit (
  id BIGSERIAL PRIMARY KEY,
  owner_username TEXT NOT NULL,
  action TEXT NOT NULL,
  order_id UUID,
  safe_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS apo_owner_audit_created_at_idx
ON apo_owner_audit(created_at DESC);

CREATE INDEX IF NOT EXISTS apo_owner_audit_order_id_idx
ON apo_owner_audit(order_id)
WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS apo_owner_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS apo_owner_credentials (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO apo_schema_migrations(version)
VALUES
  ('2026_11_26_001_initial_and_indexes'),
  ('2026_11_28_002_owner_credentials')
ON CONFLICT (version) DO NOTHING;
`;

export async function ensureDatabaseSchema(): Promise<void> {
  if (schemaInitialized) return;
  if (!migrationPromise) {
    migrationPromise = (async () => {
      const db = getPool();
      await db.query(SCHEMA_SQL);
      schemaInitialized = true;
    })().catch((err) => {
      migrationPromise = null;
      throw err;
    });
  }
  await migrationPromise;
}

export interface TestDbDriver {
  query: <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ) => Promise<QueryResult<T>>;
  withTransaction: <T>(fn: (client: PoolClient) => Promise<T>) => Promise<T>;
}

let testDbDriver: TestDbDriver | null = null;

export function __setTestDbDriver(driver: TestDbDriver | null): void {
  if (process.env.APO_ENABLE_DB_TEST_DRIVER !== '1') {
    throw new Error('Test DB driver can only be enabled when APO_ENABLE_DB_TEST_DRIVER=1.');
  }
  testDbDriver = driver;
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  if (process.env.APO_ENABLE_DB_TEST_DRIVER === '1' && testDbDriver) {
    try {
      return await testDbDriver.query<T>(text, params);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw mapDatabaseError(err);
    }
  }
  try {
    await ensureDatabaseSchema();
    const db = getPool();
    return await db.query<T>(text, params);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw mapDatabaseError(err);
  }
}

export async function withDbTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  if (process.env.APO_ENABLE_DB_TEST_DRIVER === '1' && testDbDriver) {
    try {
      return await testDbDriver.withTransaction(fn);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw mapDatabaseError(err);
    }
  }
  let client: PoolClient | null = null;
  try {
    await ensureDatabaseSchema();
    const db = getPool();
    client = await db.connect();
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure on dead connection
      }
    }
    if (err instanceof AppError) throw err;
    throw mapDatabaseError(err);
  } finally {
    client?.release();
  }
}

const REQUIRED_APO_TABLES = [
  'apo_schema_migrations',
  'apo_customers',
  'apo_orders',
  'apo_order_access_tokens',
  'apo_owner_audit',
  'apo_owner_settings',
  'apo_owner_credentials',
] as const;

function sanitizeDbErrorSummary(err: unknown): { code: string; note: string } {
  const e = err as { code?: unknown; message?: unknown };
  const code = typeof e?.code === 'string' && e.code.trim() ? e.code.trim().slice(0, 32) : 'DB_CONNECT_ERROR';
  const msg = typeof e?.message === 'string' ? e.message : '';
  if (code === '28P01' || /password authentication failed/i.test(msg)) {
    return { code, note: 'Database authentication failed. Check DATABASE_URL credentials in Secrets.' };
  }
  if (code === 'ENOTFOUND' || /getaddrinfo ENOTFOUND/i.test(msg)) {
    return { code, note: 'Database host could not be resolved via DNS (ENOTFOUND).' };
  }
  if (code === 'ECONNREFUSED') {
    return { code, note: 'Database connection was refused by the target host/port (ECONNREFUSED).' };
  }
  if (code === 'ETIMEDOUT' || /timeout/i.test(msg)) {
    return { code: 'ETIMEDOUT', note: 'Database connection timed out waiting for Neon response.' };
  }
  if (/certificate|ssl|tls/i.test(msg)) {
    return { code: 'TLS_ERROR', note: 'TLS/SSL negotiation with PostgreSQL failed.' };
  }
  if (/endpoint is disabled|exceeded|quota|suspended/i.test(msg)) {
    return { code: 'ENDPOINT_UNAVAILABLE', note: 'Remote Neon endpoint is disabled, paused, or over quota.' };
  }
  return { code, note: 'Unable to establish a live PostgreSQL query session.' };
}

export interface SafeDatabaseUrlShape {
  present: boolean;
  scheme: 'postgresql' | 'postgres' | 'invalid';
  hasWrappingQuotesOrPsqlPrefix: boolean;
  hasTrailingWhitespace: boolean;
  usesNeonPoolerHost: boolean;
  isNeonHost: boolean;
  hasUsername: boolean;
  hasPassword: boolean;
  hasDatabaseName: boolean;
  sslMode: string | null;
  hasChannelBinding: boolean;
}

export function inspectDatabaseUrlShape(): SafeDatabaseUrlShape {
  const raw = process.env.DATABASE_URL;
  if (!raw || !raw.trim()) {
    return {
      present: false,
      scheme: 'invalid',
      hasWrappingQuotesOrPsqlPrefix: false,
      hasTrailingWhitespace: false,
      usesNeonPoolerHost: false,
      isNeonHost: false,
      hasUsername: false,
      hasPassword: false,
      hasDatabaseName: false,
      sslMode: null,
      hasChannelBinding: false,
    };
  }

  const trimmed = raw.trim();
  const hasTrailingWhitespace = raw !== trimmed;
  const cleaned = stripAccidentalWrapping(raw);
  const hasWrappingQuotesOrPsqlPrefix = cleaned !== trimmed;

  try {
    const parsed = new URL(cleaned);
    const schemeRaw = parsed.protocol.replace(/:$/, '').toLowerCase();
    const scheme =
      schemeRaw === 'postgresql' ? 'postgresql' : schemeRaw === 'postgres' ? 'postgres' : 'invalid';
    const hostLower = parsed.hostname.toLowerCase();
    return {
      present: true,
      scheme,
      hasWrappingQuotesOrPsqlPrefix,
      hasTrailingWhitespace,
      usesNeonPoolerHost: hostLower.includes('-pooler.'),
      isNeonHost: hostLower.endsWith('.neon.tech'),
      hasUsername: Boolean(parsed.username),
      hasPassword: Boolean(parsed.password),
      hasDatabaseName: Boolean(parsed.pathname && parsed.pathname !== '/'),
      sslMode: parsed.searchParams.get('sslmode'),
      hasChannelBinding: parsed.searchParams.has('channel_binding'),
    };
  } catch {
    return {
      present: true,
      scheme: 'invalid',
      hasWrappingQuotesOrPsqlPrefix,
      hasTrailingWhitespace,
      usesNeonPoolerHost: false,
      isNeonHost: false,
      hasUsername: false,
      hasPassword: false,
      hasDatabaseName: false,
      sslMode: null,
      hasChannelBinding: false,
    };
  }
}

export async function checkDatabaseReachable(): Promise<{
  configured: boolean;
  reachable: boolean;
  urlShape?: SafeDatabaseUrlShape;
  migrationsTablePresent?: boolean;
  schemaTablesVerified?: boolean;
  missingTables?: string[];
  uniqueTrxIndexPresent?: boolean;
  appliedMigrationCount?: number;
  diagnosticCode?: string;
  diagnosticNote?: string;
}> {
  const urlShape = inspectDatabaseUrlShape();
  if (!isDatabaseConfigured()) {
    return { configured: false, reachable: false, urlShape };
  }
  try {
    await ensureDatabaseSchema();
    const db = getPool();
    await db.query('SELECT 1');

    const tablesRes = await db.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])`,
      [REQUIRED_APO_TABLES as unknown as string[]],
    );
    const presentSet = new Set(tablesRes.rows.map((r) => r.table_name));
    const missingTables = REQUIRED_APO_TABLES.filter((t) => !presentSet.has(t));

    const idxRes = await db.query<{ indexname: string }>(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname = 'apo_unique_wallet_trx'`,
    );

    const mig = await db.query<{ count: string }>(
      'SELECT COUNT(*) AS count FROM apo_schema_migrations',
    );
    const appliedMigrationCount = Number(mig.rows[0]?.count ?? 0);

    return {
      configured: true,
      reachable: true,
      urlShape,
      migrationsTablePresent: presentSet.has('apo_schema_migrations') && appliedMigrationCount >= 1,
      schemaTablesVerified: missingTables.length === 0,
      missingTables,
      uniqueTrxIndexPresent: idxRes.rows.length === 1,
      appliedMigrationCount,
    };
  } catch (err) {
    const diag = sanitizeDbErrorSummary(err);
    return {
      configured: true,
      reachable: false,
      urlShape,
      diagnosticCode: diag.code,
      diagnosticNote: diag.note,
    };
  }
}

export function mapDatabaseError(err: unknown): AppError {
  const pgErr = err as { code?: string; constraint?: string };
  if (pgErr?.code === '23505') {
    if (pgErr.constraint === 'apo_unique_wallet_trx') {
      return new AppError(
        409,
        'CONFLICT',
        'This transaction ID (TrxID) has already been submitted for the selected wallet method.',
      );
    }
    if (pgErr.constraint === 'apo_owner_credentials_pkey') {
      return new AppError(
        403,
        'FORBIDDEN',
        'Initial owner setup has already been completed and is locked.',
      );
    }
    return new AppError(409, 'CONFLICT', 'A conflicting record already exists.');
  }
  return new AppError(
    503,
    'PERSISTENCE_REQUIRED',
    'Persistent order database is currently unavailable. No changes were saved.',
  );
}
