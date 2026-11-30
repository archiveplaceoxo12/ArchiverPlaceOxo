import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { dbQuery, isDatabaseConfigured, withDbTransaction } from '../db/pool.ts';
import { AppError, sendSafeError } from '../middleware/errorHandler.ts';

const OWNER_COOKIE_NAME = 'apo_owner_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8-hour owner session lifetime

// Per securecoder-persona: ephemeral randomBytes(32) fallback if OWNER_SESSION_SECRET is unset
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export interface OwnerSessionPayload {
  sub: string;
  sid: string;
  exp: number;
}

export interface AuthenticatedOwnerRequest extends Request {
  ownerSession?: OwnerSessionPayload;
}

function resolveOwnerUsernameEnv(): string | undefined {
  return process.env.OWNER_ADMIN_USERNAME?.trim() || process.env.OWNER_USERNAME?.trim() || undefined;
}

function resolveOwnerPasswordHashEnv(): string | undefined {
  return (
    process.env.OWNER_ADMIN_PASSWORD_HASH?.trim() ||
    process.env.OWNER_PASSWORD_HASH?.trim() ||
    undefined
  );
}

export function getEffectiveOwnerUsername(): string | undefined {
  return resolveOwnerUsernameEnv();
}

function getSessionSecret(): string {
  const configured = process.env.OWNER_SESSION_SECRET?.trim();
  return configured && configured.length >= 32 ? configured : EPHEMERAL_SESSION_SECRET;
}

function hasExplicitInvalidShortSessionSecret(): boolean {
  const configured = process.env.OWNER_SESSION_SECRET?.trim();
  return Boolean(configured && configured.length < 32);
}

interface ParsedScryptHash {
  salt: string;
  derivedBuf: Buffer;
  N: number;
  r: number;
  p: number;
}

function stripOuterQuotes(raw: string): string {
  const t = raw.trim();
  if (
    (t.startsWith('"') && t.endsWith('"') && t.length >= 2) ||
    (t.startsWith("'") && t.endsWith("'") && t.length >= 2)
  ) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function decodeDerivedKey(rawKey: string): Buffer | null {
  const cleaned = rawKey.trim();
  if (/^[a-f0-9]{64,}$/i.test(cleaned) && cleaned.length % 2 === 0) {
    return Buffer.from(cleaned, 'hex');
  }
  // Base64 or base64url encoded 32+ byte scrypt key
  if (/^[A-Za-z0-9+/_-]{43,}={0,2}$/.test(cleaned)) {
    try {
      const normalized = cleaned.replace(/-/g, '+').replace(/_/g, '/');
      const buf = Buffer.from(normalized, 'base64');
      if (buf.length >= 32) return buf;
    } catch {
      return null;
    }
  }
  return null;
}

function parseScryptHash(stored: string): ParsedScryptHash | null {
  const clean = stripOuterQuotes(stored);
  if (!clean) return null;

  // Format 1: scrypt$<salt>$<hex|base64>
  // Format 2: $scrypt$ln=14,r=8,p=1$<salt>$<hash> or scrypt$N=16384,r=8,p=1$<salt>$<hash>
  const parts = clean.startsWith('$scrypt$')
    ? clean.slice(1).split('$')
    : clean.includes('$')
      ? clean.split('$')
      : clean.includes(':')
        ? clean.split(':')
        : [];

  if (parts.length === 3 && parts[0]?.toLowerCase() === 'scrypt') {
    const [, salt, derivedRaw] = parts;
    const derivedBuf = derivedRaw ? decodeDerivedKey(derivedRaw) : null;
    if (!salt || !derivedBuf) return null;
    return { salt, derivedBuf, N: 16384, r: 8, p: 1 };
  }

  if (parts.length === 4 && parts[0]?.toLowerCase() === 'scrypt') {
    const [, paramStr, salt, derivedRaw] = parts;
    const derivedBuf = derivedRaw ? decodeDerivedKey(derivedRaw) : null;
    if (!salt || !paramStr || !derivedBuf) return null;

    let N = 16384;
    let r = 8;
    let p = 1;
    for (const kv of paramStr.split(',')) {
      const [k, v] = kv.split('=');
      const num = Number(v);
      if (!Number.isInteger(num) || num <= 0) continue;
      if (k === 'N') N = num;
      else if (k === 'ln' && num <= 20) N = 2 ** num;
      else if (k === 'r') r = num;
      else if (k === 'p') p = num;
    }
    return { salt, derivedBuf, N, r, p };
  }

  return null;
}

export type OwnerPasswordHashDiag =
  | 'valid_scrypt'
  | 'missing'
  | 'prefixed_env_assignment'
  | 'bcrypt_unsupported'
  | 'malformed_or_plaintext';

export function diagnoseOwnerPasswordHashFormat(): OwnerPasswordHashDiag {
  const raw = resolveOwnerPasswordHashEnv();
  if (!raw) return 'missing';
  if (parseScryptHash(raw)) return 'valid_scrypt';
  const clean = stripOuterQuotes(raw);
  if (/^OWNER_(ADMIN_)?PASSWORD_HASH\s*=/.test(clean)) return 'prefixed_env_assignment';
  if (/^\$2[aby]\$\d{2}\$/.test(clean)) return 'bcrypt_unsupported';
  return 'malformed_or_plaintext';
}

export function getMissingOwnerAuthVars(): string[] {
  const missing: string[] = [];
  if (!resolveOwnerUsernameEnv()) missing.push('OWNER_ADMIN_USERNAME');
  const hashDiag = diagnoseOwnerPasswordHashFormat();
  if (hashDiag === 'missing') {
    missing.push('OWNER_ADMIN_PASSWORD_HASH');
  } else if (hashDiag !== 'valid_scrypt') {
    missing.push('OWNER_ADMIN_PASSWORD_HASH (invalid scrypt format)');
  }
  const sess = process.env.OWNER_SESSION_SECRET?.trim();
  if (!sess || sess.length < 32) missing.push('OWNER_SESSION_SECRET');
  return missing;
}

export function hasValidEnvOwnerCredentials(): boolean {
  const user = resolveOwnerUsernameEnv();
  const hash = resolveOwnerPasswordHashEnv();
  return Boolean(user && hash && parseScryptHash(hash));
}

export function isOwnerAuthConfigured(): boolean {
  const user = resolveOwnerUsernameEnv();
  const hash = resolveOwnerPasswordHashEnv();
  const sess = process.env.OWNER_SESSION_SECRET?.trim();
  return Boolean(user && hash && parseScryptHash(hash) && sess && sess.length >= 32);
}

export function hashPasswordWithScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedHex = crypto
    .scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 })
    .toString('hex');
  return `scrypt$${salt}$${derivedHex}`;
}

export function verifyScryptPassword(password: string, storedHash: string): boolean {
  const parsed = parseScryptHash(storedHash);
  if (!parsed) return false;

  const actualDerived = crypto.scryptSync(password, parsed.salt, parsed.derivedBuf.length, {
    N: parsed.N,
    r: parsed.r,
    p: parsed.p,
  });
  return (
    actualDerived.length === parsed.derivedBuf.length &&
    crypto.timingSafeEqual(actualDerived, parsed.derivedBuf)
  );
}

function timingSafeStringEqual(aStr: string, bStr: string): boolean {
  const a = Buffer.from(aStr, 'utf8');
  const b = Buffer.from(bStr, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyOwnerCredentials(username: string, password: string): boolean {
  const expectedUsername = resolveOwnerUsernameEnv();
  const expectedHash = resolveOwnerPasswordHashEnv();
  if (!expectedUsername || !expectedHash) return false;

  const userMatches = timingSafeStringEqual(username.trim(), expectedUsername);
  const passMatches = verifyScryptPassword(password, expectedHash);
  return userMatches && passMatches;
}

interface DbOwnerCredentialRow {
  username: string;
  password_hash: string;
  created_at?: Date | string;
  updated_at?: Date | string;
}

async function readDbOwnerCredential(): Promise<{
  reachable: boolean;
  record: DbOwnerCredentialRow | null;
}> {
  if (!isDatabaseConfigured()) {
    return { reachable: false, record: null };
  }
  try {
    const res = await dbQuery<DbOwnerCredentialRow>(
      'SELECT username, password_hash, created_at, updated_at FROM apo_owner_credentials WHERE id = 1',
    );
    return {
      reachable: true,
      record: res.rows[0] ?? null,
    };
  } catch {
    return { reachable: false, record: null };
  }
}

export interface OwnerAuthStatusInfo {
  configured: boolean;
  setupRequired: boolean;
  setupLocked: boolean;
  credentialSource: 'env' | 'database' | 'none';
  envOverrideActive: boolean;
  databaseConfigured: boolean;
  databaseReachable: boolean;
  sessionSecretConfigured: boolean;
  canChangePasswordInApp: boolean;
  missingVars: string[];
}

interface ResolvedActiveCredentials {
  source: 'env' | 'database' | 'none';
  username: string | null;
  passwordHash: string | null;
  databaseConfigured: boolean;
  databaseReachable: boolean;
}

async function resolveActiveOwnerCredentials(): Promise<ResolvedActiveCredentials> {
  const dbConfigured = isDatabaseConfigured();

  // Configured valid environment credentials always take precedence over DB fallback
  if (hasValidEnvOwnerCredentials()) {
    return {
      source: 'env',
      username: resolveOwnerUsernameEnv()!,
      passwordHash: resolveOwnerPasswordHashEnv()!,
      databaseConfigured: dbConfigured,
      databaseReachable: dbConfigured,
    };
  }

  if (!dbConfigured) {
    return {
      source: 'none',
      username: null,
      passwordHash: null,
      databaseConfigured: false,
      databaseReachable: false,
    };
  }

  const dbCred = await readDbOwnerCredential();
  if (dbCred.record && parseScryptHash(dbCred.record.password_hash)) {
    return {
      source: 'database',
      username: dbCred.record.username,
      passwordHash: dbCred.record.password_hash,
      databaseConfigured: true,
      databaseReachable: dbCred.reachable,
    };
  }

  return {
    source: 'none',
    username: null,
    passwordHash: null,
    databaseConfigured: true,
    databaseReachable: dbCred.reachable,
  };
}

export async function getOwnerAuthStatusAsync(): Promise<OwnerAuthStatusInfo> {
  const resolved = await resolveActiveOwnerCredentials();
  const invalidShortSess = hasExplicitInvalidShortSessionSecret();
  const sessConfigured = Boolean(process.env.OWNER_SESSION_SECRET?.trim() && !invalidShortSess);
  const configured = resolved.source !== 'none' && !invalidShortSess;
  const setupRequired =
    resolved.source === 'none' &&
    resolved.databaseConfigured &&
    resolved.databaseReachable &&
    !invalidShortSess;

  const missingVars: string[] = [];
  if (!configured) {
    if (!resolved.databaseConfigured) {
      missingVars.push(...getMissingOwnerAuthVars(), 'DATABASE_URL');
    } else if (!resolved.databaseReachable) {
      missingVars.push(
        'DATABASE_URL (database unreachable — cannot check or save persistent owner credentials)',
      );
    } else if (invalidShortSess) {
      missingVars.push('OWNER_SESSION_SECRET (must be at least 32 characters)');
    }
  }

  return {
    configured,
    setupRequired,
    setupLocked: resolved.source !== 'none',
    credentialSource: resolved.source,
    envOverrideActive: resolved.source === 'env',
    databaseConfigured: resolved.databaseConfigured,
    databaseReachable: resolved.databaseReachable,
    sessionSecretConfigured: sessConfigured,
    canChangePasswordInApp: resolved.source === 'database',
    missingVars,
  };
}

export async function isOwnerAuthConfiguredAsync(): Promise<boolean> {
  const status = await getOwnerAuthStatusAsync();
  return status.configured;
}

export async function verifyOwnerCredentialsAsync(
  username: string,
  password: string,
): Promise<{ valid: boolean; canonicalUsername: string | null; source: 'env' | 'database' | 'none' }> {
  const active = await resolveActiveOwnerCredentials();
  if (active.source === 'none' || !active.username || !active.passwordHash || hasExplicitInvalidShortSessionSecret()) {
    return { valid: false, canonicalUsername: null, source: active.source };
  }

  const userMatches = timingSafeStringEqual(username.trim(), active.username);
  const passMatches = verifyScryptPassword(password, active.passwordHash);
  return {
    valid: userMatches && passMatches,
    canonicalUsername: userMatches && passMatches ? active.username : null,
    source: active.source,
  };
}

const USERNAME_REGEX = /^[a-zA-Z0-9._@-]{3,64}$/;

export const initialOwnerSetupSchema = z
  .object({
    username: z
      .string()
      .trim()
      .regex(
        USERNAME_REGEX,
        'Owner username must be 3–64 characters using letters, numbers, or . _ @ - only.',
      ),
    password: z
      .string()
      .min(12, 'Owner password must be at least 12 characters long.')
      .max(256, 'Owner password must be 256 characters or fewer.'),
    confirmPassword: z.string().min(1, 'Please confirm your owner password.').max(256),
  })
  .strict()
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Password and Confirm Password do not match.',
    path: ['confirmPassword'],
  });

export const changeOwnerCredentialsSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current owner password is required.').max(256),
    newUsername: z
      .string()
      .trim()
      .regex(
        USERNAME_REGEX,
        'Owner username must be 3–64 characters using letters, numbers, or . _ @ - only.',
      ),
    newPassword: z
      .string()
      .min(12, 'New owner password must be at least 12 characters long.')
      .max(256, 'New owner password must be 256 characters or fewer.'),
    confirmNewPassword: z.string().min(1, 'Please confirm your new password.').max(256),
  })
  .strict()
  .refine((d) => d.newPassword === d.confirmNewPassword, {
    message: 'New password and confirmation do not match.',
    path: ['confirmNewPassword'],
  });

export async function claimInitialOwnerCredentials(rawInput: unknown): Promise<{
  setupCompleted: true;
  verified: true;
  username: string;
  storageMode: 'database';
}> {
  if (hasValidEnvOwnerCredentials()) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Owner authentication is already configured via server Secrets. Initial setup is locked.',
    );
  }
  if (hasExplicitInvalidShortSessionSecret()) {
    throw new AppError(
      503,
      'NOT_CONFIGURED',
      'OWNER_SESSION_SECRET in server Secrets is shorter than 32 characters.',
    );
  }
  if (!isDatabaseConfigured()) {
    throw new AppError(
      503,
      'PERSISTENCE_REQUIRED',
      'Neon PostgreSQL (DATABASE_URL) must be configured so owner credentials can be saved persistently.',
    );
  }

  const parsed = initialOwnerSetupSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid owner setup details.',
    );
  }

  const { username, password } = parsed.data;
  const passwordHash = hashPasswordWithScrypt(password);
  if (!verifyScryptPassword(password, passwordHash)) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Generated scrypt hash failed self-verification.');
  }

  const savedUsername = await withDbTransaction(async (client) => {
    const inserted = await client.query<{ username: string; password_hash: string }>(
      `INSERT INTO apo_owner_credentials (id, username, password_hash, created_at, updated_at)
       VALUES (1, $1, $2, NOW(), NOW())
       ON CONFLICT (id) DO NOTHING
       RETURNING username, password_hash`,
      [username, passwordHash],
    );

    const row = inserted.rows[0];
    if (!row) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Initial owner setup has already been completed and is locked. Sign in with your existing owner credentials.',
      );
    }

    if (!verifyScryptPassword(password, row.password_hash)) {
      throw new AppError(
        500,
        'INTERNAL_ERROR',
        'Persisted owner credential failed immediate scrypt verification.',
      );
    }

    await client.query(
      `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
       VALUES ($1, 'INITIAL_OWNER_SETUP_COMPLETED', NULL, $2::jsonb)`,
      [row.username, JSON.stringify({ storageMode: 'database', scryptVerified: true })],
    );

    return row.username;
  });

  // Final end-to-end verification against live credential resolver
  const postVerify = await verifyOwnerCredentialsAsync(savedUsername, password);
  if (!postVerify.valid) {
    throw new AppError(
      500,
      'INTERNAL_ERROR',
      'Saved owner credential could not be verified after commit.',
    );
  }

  return {
    setupCompleted: true,
    verified: true,
    username: savedUsername,
    storageMode: 'database',
  };
}

export async function changeOwnerCredentialsAsync(
  authenticatedUsername: string,
  rawInput: unknown,
): Promise<{
  updated: true;
  verified: true;
  username: string;
  storageMode: 'database';
}> {
  if (hasValidEnvOwnerCredentials()) {
    throw new AppError(
      409,
      'CONFLICT',
      'Owner credentials are currently controlled by environment Secrets (OWNER_ADMIN_USERNAME / OWNER_ADMIN_PASSWORD_HASH). Remove or update them in Secrets to switch to dashboard-managed credentials.',
    );
  }

  const parsed = changeOwnerCredentialsSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid credential update payload.',
    );
  }

  const { currentPassword, newUsername, newPassword } = parsed.data;
  const currentCheck = await verifyOwnerCredentialsAsync(authenticatedUsername, currentPassword);
  if (!currentCheck.valid || currentCheck.source !== 'database') {
    throw new AppError(403, 'FORBIDDEN', 'Current owner password is incorrect.');
  }

  const nextHash = hashPasswordWithScrypt(newPassword);
  if (!verifyScryptPassword(newPassword, nextHash)) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Generated scrypt hash failed verification.');
  }

  const savedUsername = await withDbTransaction(async (client) => {
    const upd = await client.query<{ username: string; password_hash: string }>(
      `UPDATE apo_owner_credentials
       SET username = $1,
           password_hash = $2,
           updated_at = NOW()
       WHERE id = 1
       RETURNING username, password_hash`,
      [newUsername, nextHash],
    );

    const row = upd.rows[0];
    if (!row || !verifyScryptPassword(newPassword, row.password_hash)) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to update persistent owner credentials.');
    }

    await client.query(
      `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
       VALUES ($1, 'OWNER_CREDENTIALS_UPDATED', NULL, $2::jsonb)`,
      [row.username, JSON.stringify({ previousUsername: authenticatedUsername, scryptVerified: true })],
    );

    return row.username;
  });

  const postVerify = await verifyOwnerCredentialsAsync(savedUsername, newPassword);
  if (!postVerify.valid) {
    throw new AppError(
      500,
      'INTERNAL_ERROR',
      'Updated owner credential could not be verified after commit.',
    );
  }

  return {
    updated: true,
    verified: true,
    username: savedUsername,
    storageMode: 'database',
  };
}

function signData(data: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(data).digest('base64url');
}

export function deriveCsrfToken(sessionId: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(`csrf:${sessionId}`)
    .digest('base64url');
}

export function createOwnerSessionCookieValue(username: string): {
  cookieValue: string;
  csrfToken: string;
  session: OwnerSessionPayload;
} {
  const session: OwnerSessionPayload = {
    sub: username,
    sid: crypto.randomBytes(16).toString('hex'),
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url');
  const sig = signData(payloadB64);
  return {
    cookieValue: `${payloadB64}.${sig}`,
    csrfToken: deriveCsrfToken(session.sid),
    session,
  };
}

export function parseAndVerifyOwnerCookie(rawCookie: string | undefined): OwnerSessionPayload | null {
  if (!rawCookie) return null;
  const dotIdx = rawCookie.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = rawCookie.slice(0, dotIdx);
  const sig = rawCookie.slice(dotIdx + 1);
  if (!payloadB64 || !sig) return null;

  const expectedSig = signData(payloadB64);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as OwnerSessionPayload;
    if (
      typeof parsed?.sub !== 'string' ||
      typeof parsed?.sid !== 'string' ||
      typeof parsed?.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function readCookieFromRequest(req: Request, cookieName: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  const pairs = header.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const name = pair.slice(0, idx).trim();
    if (name === cookieName) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return undefined;
}

function isRequestHttps(req: Request): boolean {
  const fwdProto = req.headers['x-forwarded-proto'];
  if (typeof fwdProto === 'string' && fwdProto.split(',')[0]?.trim().toLowerCase() === 'https') {
    return true;
  }
  return req.secure === true;
}

export function setOwnerSessionCookie(req: Request, res: Response, cookieValue: string): void {
  const https = isRequestHttps(req) || process.env.NODE_ENV === 'production';
  const parts = [
    `${OWNER_COOKIE_NAME}=${encodeURIComponent(cookieValue)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (https) {
    // Required for HTTPS iframe contexts in Google AI Studio preview
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearOwnerSessionCookie(req: Request, res: Response): void {
  const https = isRequestHttps(req) || process.env.NODE_ENV === 'production';
  const parts = [`${OWNER_COOKIE_NAME}=`, 'HttpOnly', 'Path=/', 'Max-Age=0'];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export async function verifyActiveOwnerSession(
  req: Request,
): Promise<{ status: OwnerAuthStatusInfo; session: OwnerSessionPayload | null }> {
  const status = await getOwnerAuthStatusAsync();
  const active = await resolveActiveOwnerCredentials();
  if (!status.configured || active.source === 'none' || !active.username) {
    return { status, session: null };
  }
  const rawCookie = readCookieFromRequest(req, OWNER_COOKIE_NAME);
  const session = parseAndVerifyOwnerCookie(rawCookie);
  if (!session || !timingSafeStringEqual(session.sub, active.username)) {
    return { status, session: null };
  }
  return { status, session };
}

export async function requireOwnerSession(
  req: AuthenticatedOwnerRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { status, session } = await verifyActiveOwnerSession(req);
    if (!status.configured) {
      sendSafeError(
        res,
        403,
        'FORBIDDEN',
        status.setupRequired
          ? 'Initial owner setup has not been completed yet.'
          : 'Owner authentication is not configured on the server.',
      );
      return;
    }

    if (!session) {
      sendSafeError(res, 403, 'FORBIDDEN', 'Owner sign-in is required to access this resource.');
      return;
    }

    req.ownerSession = session;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireOwnerCsrf(
  req: AuthenticatedOwnerRequest,
  res: Response,
  next: NextFunction,
): void {
  const session = req.ownerSession;
  if (!session) {
    sendSafeError(res, 403, 'FORBIDDEN', 'Owner session is missing.');
    return;
  }

  const providedToken = req.headers['x-csrf-token'];
  if (typeof providedToken !== 'string' || !providedToken.trim()) {
    sendSafeError(res, 403, 'FORBIDDEN', 'Missing CSRF token header.');
    return;
  }

  const expectedToken = deriveCsrfToken(session.sid);
  const a = Buffer.from(providedToken.trim(), 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    sendSafeError(res, 403, 'FORBIDDEN', 'Invalid CSRF verification token.');
    return;
  }

  next();
}

export function assertOwnerSessionConfigured(): void {
  if (!isOwnerAuthConfigured()) {
    const missing = getMissingOwnerAuthVars();
    throw new AppError(
      403,
      'FORBIDDEN',
      `Owner authentication is not configured yet. Missing server environment variables: ${missing.join(', ')}.`,
    );
  }
}

export { OWNER_COOKIE_NAME };

