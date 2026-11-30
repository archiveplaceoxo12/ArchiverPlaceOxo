import { CONFIRMED_OWNER_EMAIL, getFirebaseServerConfig } from '../security/verifyOwnerFirebaseToken.ts';

export type SecretDiagnosticStatus = 'present' | 'missing' | 'format_issue';

export interface EnvChecklistItem {
  name: string;
  category:
    | 'existing_ai_game'
    | 'new_ff_glory'
    | 'payment_wallet'
    | 'database'
    | 'owner_auth'
    | 'limits';
  status: SecretDiagnosticStatus;
  note: string;
}

const BD_WALLET_RE = /^01[3-9]\d{8}$/;

function checkPresence(name: string): SecretDiagnosticStatus {
  return process.env[name]?.trim() ? 'present' : 'missing';
}

export function getSafeEnvDiagnostics(): EnvChecklistItem[] {
  let firebaseStatus: SecretDiagnosticStatus = 'missing';
  let firebaseNote = 'firebase-applet-config.json unavailable';
  try {
    const cfg = getFirebaseServerConfig();
    firebaseStatus = 'present';
    firebaseNote = `Connected to Firebase project ${cfg.projectId} (named DB ${cfg.firestoreDatabaseId})`;
  } catch {
    firebaseStatus = 'missing';
  }

  const checkWallet = (name: string): SecretDiagnosticStatus => {
    const val = process.env[name]?.trim();
    if (!val) return 'missing';
    return BD_WALLET_RE.test(val) ? 'present' : 'format_issue';
  };

  const ffBaseRaw = process.env.FF_GLORY_BASE_URL?.trim();
  const ffBaseStatus: SecretDiagnosticStatus = !ffBaseRaw
    ? 'present'
    : ffBaseRaw.replace(/\/+$/, '').toLowerCase() === 'https://ff-glory.xyz'
      ? 'present'
      : 'format_issue';

  const appCheckKeySet = Boolean(
    process.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY?.trim(),
  );

  return [
    {
      name: 'GROQ_API_KEY',
      category: 'existing_ai_game',
      status: checkPresence('GROQ_API_KEY'),
      note: 'Groq AI Chat provider secret',
    },
    {
      name: 'GAMESKINBO_API_KEY',
      category: 'existing_ai_game',
      status: checkPresence('GAMESKINBO_API_KEY'),
      note: 'Games Kinbo Free Fire player lookup secret',
    },
    {
      name: 'FFGLORY_API_KEY',
      category: 'existing_ai_game',
      status: checkPresence('FFGLORY_API_KEY'),
      note: 'Legacy Store (ffglory.pro) secret — kept isolated',
    },
    {
      name: 'FF_GLORY_API_KEY',
      category: 'new_ff_glory',
      status: checkPresence('FF_GLORY_API_KEY'),
      note: 'Single FF GLORY (ff-glory.xyz) reseller key',
    },
    {
      name: 'FF_GLORY_BASE_URL',
      category: 'new_ff_glory',
      status: ffBaseStatus,
      note: ffBaseRaw
        ? ffBaseStatus === 'present'
          ? 'Verified exact match to https://ff-glory.xyz'
          : 'Configured host does not match required https://ff-glory.xyz'
        : 'Uses fixed verified default https://ff-glory.xyz',
    },
    {
      name: 'FIREBASE_FIRESTORE',
      category: 'database',
      status: firebaseStatus,
      note: firebaseNote,
    },
    {
      name: 'OWNER_EMAIL_ALLOWLIST',
      category: 'owner_auth',
      status: CONFIRMED_OWNER_EMAIL === 'archiveplaceoxo@gmail.com' ? 'present' : 'format_issue',
      note: `Enforced via Firebase Google ID token (email_verified === true) & Firestore Rules`,
    },
    {
      name: 'FIREBASE_APP_CHECK',
      category: 'owner_auth',
      status: appCheckKeySet ? 'present' : 'missing',
      note: appCheckKeySet
        ? 'reCAPTCHA v3 App Check initialized for guest writes'
        : 'Optional reCAPTCHA v3 site key not set; guest forms protected by honeypot, cooldown & Firestore rules',
    },
    {
      name: 'PAYMENT_BKASH_NUMBER',
      category: 'payment_wallet',
      status: checkWallet('PAYMENT_BKASH_NUMBER'),
      note: 'Public receiving bKash wallet number (11-digit BD 01XXXXXXXXX)',
    },
    {
      name: 'PAYMENT_NAGAD_NUMBER',
      category: 'payment_wallet',
      status: checkWallet('PAYMENT_NAGAD_NUMBER'),
      note: 'Public receiving Nagad wallet number (11-digit BD 01XXXXXXXXX)',
    },
    {
      name: 'PAYMENT_UPAY_NUMBER',
      category: 'payment_wallet',
      status: checkWallet('PAYMENT_UPAY_NUMBER'),
      note: 'Public receiving Upay wallet number (11-digit BD 01XXXXXXXXX)',
    },
  ];
}
