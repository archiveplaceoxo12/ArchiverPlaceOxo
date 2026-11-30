# ArchiverPlaceOxo Firestore Security Specification (Phase 0)

## 1. Confirmed Owner Identity
- `OWNER_EMAIL`: `archiveplaceoxo@gmail.com`
- Enforcement: Both `firestore.rules` (`request.auth != null && request.auth.token.email == 'archiveplaceoxo@gmail.com' && request.auth.token.email_verified == true`) and server JWKS JWT verification enforce this exact verified email.

## 2. Core Data Invariants
1. **Guest Order Creation Integrity**: Guests (`request.auth == null`) may create an `orders/{orderId}` document ONLY when:
   - Exact required/allowed keys exist (no extra shadow fields).
   - `paymentStatus == 'AWAITING_PAYMENT'` and `fulfillmentStatus == 'NOT_SUBMITTED'`.
   - `currency == 'BDT'`.
   - `service` / `targetId` / `region` satisfy strict service-specific rules (`LIKES`: 5–24 digits + `IND|BD|PK|SG|ME|BR`; `GUILD`: 1–32 digits + `IND|BD|PK|SG`).
   - `priceBdt` equals the authoritative price stored in `/publicConfig/catalog` (and the service is enabled).
   - `receivingNumber` equals the configured wallet number in `/publicConfig/catalog` for `walletMethod`.
   - A matching `tracking/{trackingHash}` document is created atomically in the exact same `writeBatch` (`getAfter()`).
2. **Tracking Privacy & No Enumeration**:
   - `/tracking/{trackingHash}` requires `trackingHash` to be a 64-char lowercase hex SHA-256 digest (`^[a-f0-9]{64}$`).
   - `allow list` on `/tracking` is strictly owner-only (`false` for guests/non-owners).
   - `tracking` documents NEVER store `senderPhone`, `trxId`, `walletMethod`, `receivingNumber`, `supplierCostInr`, `privateProfitBdt`, `submissionLock`, or secret hashes.
3. **Payment Submission & Duplicate TrxID Atomicity**:
   - Guests may create `/paymentSubmissions/{trackingHash}` ONCE (`!exists(...)`) ONLY if `/tracking/{trackingHash}` already exists for the same `orderId` and a matching `/paymentTrxClaims/{method}_{trxId}` does not exist and is created atomically in the same batch (`getAfter()`).
   - Neither `/paymentSubmissions` nor `/paymentTrxClaims` can be read, listed, or updated by guests or non-owner Google accounts.
   - Re-using the same `(method, trxId)` fails atomically because `/paymentTrxClaims/{claimId}` already exists (`allow update: if false`).
4. **Owner Isolation**:
   - Any signed-in Google account whose email != `archiveplaceoxo@gmail.com` or `email_verified != true` is denied ALL owner reads/writes and cannot even spoof guest creates (`request.auth == null` required on guest paths).
5. **Append-Only Owner Audit & Denial of Wallet Caps**:
   - Every document ID uses `isValidId` (`^[a-zA-Z0-9_\-]+$`, <= 128 chars) or 64-hex SHA-256 regex.
   - Every string field enforces strict `.size()` upper bounds.
   - `createdAt` / `updatedAt` timestamps on creates must match `request.time`.

## 3. "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on Order Create**: Guest creates `/orders/{id}` adding `{ isVerified: true }` or `{ paymentStatus: 'PAYMENT_VERIFIED' }` -> DENIED (`hasOnly` + `paymentStatus == 'AWAITING_PAYMENT'`).
2. **Price Tampering on Order Create**: Guest creates `/orders/{id}` with `service: 'LIKES'`, `priceBdt: 1` (below `publicConfig/catalog` `130`) -> DENIED (`priceBdt == catalog.likesPriceBdt`).
3. **Disabled Service Order**: When `guildEnabled == false` in `publicConfig/catalog`, guest attempts to create a `GUILD` order -> DENIED.
4. **Cross-Region Bypass**: Guest creates a `GUILD` order with `region: 'BR'` or `'ME'` -> DENIED (`region in ['IND', 'BD', 'PK', 'SG']`).
5. **Orphan Order Without Tracking Batch**: Guest creates `/orders/{id}` alone without `tracking/{trackingHash}` in the same batch -> DENIED (`getAfter(tracking)` fails).
6. **Public Order List / Read**: Unauthenticated client calls `getDocs(collection(db, 'orders'))` or `getDoc(doc(db, 'orders', id))` -> DENIED (`allow get, list: if isOwner()`).
7. **Public Tracking Collection List**: Unauthenticated client calls `getDocs(collection(db, 'tracking'))` -> DENIED (`allow list: if isOwner()`).
8. **Duplicate TrxID Replay**: Guest submits a second `/paymentSubmissions/{otherHash}` reusing `BKASH_TX123` -> DENIED (`paymentTrxClaims/BKASH_TX123` already exists; batch fails).
9. **Spoofed Claim Mismatch**: Guest tries to create `/paymentTrxClaims/BKASH_OTHER` whose `claimId != method + '_' + trxId` or without paired `paymentSubmissions` -> DENIED (`getAfter` + ID check).
10. **Customer Self-Approval / Status Forgery**: Guest tries to update `/tracking/{hash}` setting `paymentLabel: 'Paid'` or `fulfillmentLabel: 'Completed'` or directly updates `/orders/{id}` -> DENIED.
11. **Non-Owner Google Account Spoof / Unverified Email**: User signed in as `attacker@gmail.com` or `email_verified: false` reads `/orders`, `/paymentSubmissions`, `/appSettings/private`, or updates `/publicConfig/catalog` -> DENIED (`isOwner()`).
12. **ID & Payload Poisoning**: Guest sends a 2KB `orderId`, `customerNote` > 200 chars, or client-forged `createdAt` != `request.time` -> DENIED.
