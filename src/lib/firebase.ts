import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { ReCaptchaV3Provider, initializeAppCheck } from 'firebase/app-check';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const CONFIRMED_OWNER_EMAIL = 'archiveplaceoxo@gmail.com';
export const FIREBASE_CONFIG = firebaseConfig;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Preserve explicit provisioned named Firestore database ID
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
  login_hint: CONFIRMED_OWNER_EMAIL,
});

const recaptchaSiteKey = (
  import.meta.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY ||
  firebaseConfig.recaptchaSiteKey ||
  ''
).trim();

let appCheckActive = false;
if (typeof window !== 'undefined' && recaptchaSiteKey.length > 0) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
    appCheckActive = true;
  } catch {
    appCheckActive = false;
  }
}

export const appCheckStatus = {
  configured: Boolean(recaptchaSiteKey),
  initialized: appCheckActive,
  provider: recaptchaSiteKey ? ('recaptcha-v3' as const) : ('none' as const),
  enforced: false,
};

let connectionChecked = false;
export async function testConnection(): Promise<{ reachable: boolean; error?: string }> {
  try {
    await getDocFromServer(doc(db, 'publicConfig', 'catalog'));
    connectionChecked = true;
    return { reachable: true };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { reachable: false, error: msg };
    }
    // 404 or rule denial still proves Firestore backend connectivity
    connectionChecked = true;
    return { reachable: true };
  }
}

if (typeof window !== 'undefined' && !connectionChecked) {
  void testConnection();
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function extractFriendlyFirestoreMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed && typeof parsed.error === 'string') {
      return mapRawFirestoreErrorText(parsed.error);
    }
  } catch {
    // Plain error message
  }
  return mapRawFirestoreErrorText(raw);
}

function mapRawFirestoreErrorText(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes('quota exceeded')) {
    return 'Firestore daily free quota limit exceeded. Quota resets tomorrow.';
  }
  if (lower.includes('already-exists')) {
    return 'This record already exists (duplicate Transaction ID or order reference).';
  }
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'Permission denied by Firestore Security Rules. Verify inputs, catalog availability, or check if this TrxID was already submitted.';
  }
  if (lower.includes('offline') || lower.includes('network')) {
    return 'Network unavailable while reaching Firestore. Please check your connection and try again.';
  }
  return text;
}
