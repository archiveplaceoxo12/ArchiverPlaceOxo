import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { AppError } from '../middleware/errorHandler.ts';

export const CONFIRMED_OWNER_EMAIL = (
  process.env.OWNER_EMAIL?.trim() || 'archiveplaceoxo@gmail.com'
).toLowerCase();

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;
export function getFirebaseServerConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const envDatabaseId = process.env.FIRESTORE_DATABASE_ID?.trim();
  const raw =
    envProjectId && envDatabaseId
      ? { projectId: envProjectId, firestoreDatabaseId: envDatabaseId }
      : (JSON.parse(
          fs.readFileSync(
            path.resolve(process.cwd(), 'firebase-applet-config.json'),
            'utf8',
          ),
        ) as Partial<FirebaseAppletConfig>);
  if (!raw.projectId || !raw.firestoreDatabaseId) {
    throw new AppError(
      503,
      'NOT_CONFIGURED',
      'firebase-applet-config.json is missing projectId or firestoreDatabaseId.',
    );
  }
  cachedConfig = {
    projectId: raw.projectId,
    firestoreDatabaseId: raw.firestoreDatabaseId,
  };
  return cachedConfig;
}

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
  ),
);

export interface VerifiedOwnerIdentity {
  uid: string;
  email: string;
  emailVerified: true;
  idToken: string;
}

export type TokenVerifierFn = (
  idToken: string,
  expectedProjectId: string,
  expectedEmail: string,
) => Promise<{ uid: string; email: string; emailVerified: boolean }>;

let customTestVerifier: TokenVerifierFn | null = null;

export function __setTestFirebaseTokenVerifier(verifier: TokenVerifierFn | null): void {
  if (process.env.APO_ENABLE_DB_TEST_DRIVER !== '1' && process.env.NODE_ENV !== 'test') {
    throw new Error('Test token verifier override is restricted to test execution.');
  }
  customTestVerifier = verifier;
}

export function extractBearerToken(headerValue: unknown): string | null {
  if (typeof headerValue !== 'string') return null;
  const trimmed = headerValue.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

export async function verifyOwnerFirebaseIdToken(idToken: string): Promise<VerifiedOwnerIdentity> {
  const { projectId } = getFirebaseServerConfig();
  if (!idToken || idToken.length < 32 || idToken.length > 8192) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid Firebase authentication token.');
  }

  let uid = '';
  let email = '';
  let emailVerified = false;

  if (customTestVerifier) {
    const res = await customTestVerifier(idToken, projectId, CONFIRMED_OWNER_EMAIL);
    uid = res.uid;
    email = res.email;
    emailVerified = res.emailVerified;
  } else {
    try {
      const { payload } = await jwtVerify(idToken, FIREBASE_JWKS, {
        issuer: `https://securetoken.google.com/${projectId}`,
        audience: projectId,
        algorithms: ['RS256'],
      });
      uid = typeof payload.sub === 'string' ? payload.sub.trim() : '';
      email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
      emailVerified = payload.email_verified === true;
    } catch {
      throw new AppError(
        401,
        'UNAUTHORIZED',
        'Invalid or expired Firebase ID token. Please sign in again.',
      );
    }
  }

  if (!uid) {
    throw new AppError(401, 'UNAUTHORIZED', 'Firebase token missing valid subject UID.');
  }
  if (!emailVerified) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Owner Google account email must be verified (email_verified === true).',
    );
  }
  if (email.toLowerCase() !== CONFIRMED_OWNER_EMAIL) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `Access denied. Only confirmed owner account (${CONFIRMED_OWNER_EMAIL}) is permitted.`,
    );
  }

  return {
    uid,
    email: CONFIRMED_OWNER_EMAIL,
    emailVerified: true,
    idToken,
  };
}

export interface AuthenticatedFirebaseOwnerRequest extends Request {
  ownerIdentity?: VerifiedOwnerIdentity;
}

export async function requireVerifiedOwnerBearer(
  req: AuthenticatedFirebaseOwnerRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      throw new AppError(
        401,
        'UNAUTHORIZED',
        'Owner Authorization Bearer Firebase ID token is required.',
      );
    }
    const verified = await verifyOwnerFirebaseIdToken(token);
    req.ownerIdentity = verified;
    next();
  } catch (err) {
    next(err);
  }
}
