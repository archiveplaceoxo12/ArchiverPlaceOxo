// Client-side CSPRNG generation + SHA-256 hashing for unguessable guest tracking secrets.
// Raw secret is shown once to the customer and never written to Firestore or browser localStorage.

const TRACKING_SECRET_RE = /^[A-Za-z0-9_-]{32,128}$/;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bytesToHex(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += arr[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export async function hashTrackingSecret(rawSecret: string): Promise<string> {
  const clean = rawSecret.trim();
  if (!TRACKING_SECRET_RE.test(clean)) {
    throw new Error(
      'Invalid private tracking secret format. Paste the complete 256-bit tracking secret saved at checkout.',
    );
  }
  const encoded = new TextEncoder().encode(clean);
  const digest = await window.crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(digest);
}

export async function createTrackingCredential(): Promise<{
  secret: string;
  trackingHash: string;
}> {
  const randomBytes = new Uint8Array(32);
  window.crypto.getRandomValues(randomBytes);
  const secret = bytesToBase64Url(randomBytes);
  const trackingHash = await hashTrackingSecret(secret);
  return { secret, trackingHash };
}

export function generateGuestOrderIdentifiers(): {
  orderId: string;
  orderCode: string;
  customerId: string;
} {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const rand = (len: number) => {
    const bytes = new Uint8Array(len);
    window.crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += alphabet[bytes[i]! % alphabet.length];
    }
    return out;
  };
  const orderId = `ord_${Date.now().toString(36)}_${rand(10).toLowerCase()}`;
  const orderCode = `APO-ORD-${rand(8)}`;
  const customerId = `APO-${rand(7)}`;
  return { orderId, orderCode, customerId };
}
