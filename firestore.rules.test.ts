import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const BLUEPRINT_PATH = path.resolve(process.cwd(), 'firebase-blueprint.json');
const SECURITY_SPEC_PATH = path.resolve(process.cwd(), 'security_spec.md');

const rulesText = fs.readFileSync(RULES_PATH, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8')) as {
  entities: Record<
    string,
    {
      properties: Record<string, { maxLength?: number; pattern?: string; enum?: string[] }>;
      required?: string[];
    }
  >;
  firestore: Record<string, unknown>;
};

describe('Firestore Security Rules & Blueprint Synchronicity (Eight Pillars)', () => {
  it('enforces global deny-all catch-all rule', () => {
    assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
    assert.equal(/allow\s+read,\s*write:\s*if\s*true/.test(rulesText), false);
    assert.equal(/allow\s+(read|write|get|list|create|update|delete):\s*if\s*true/.test(rulesText), false);
  });

  it('hardcodes confirmed verified OWNER_EMAIL across owner checks', () => {
    assert.match(
      rulesText,
      /function isOwner\(\) \{\s*return request\.auth != null\s*&& request\.auth\.token\.email == 'archiveplaceoxo@gmail\.com'\s*&& request\.auth\.token\.email_verified == true;\s*\}/,
    );
    assert.ok(fs.existsSync(SECURITY_SPEC_PATH));
  });

  it('prohibits public listing of orders, tracking, paymentSubmissions, paymentTrxClaims, appSettings, ownerAudit, and publicConfig', () => {
    assert.match(rulesText, /match \/publicConfig\/\{docId\}[\s\S]*allow list: if false;/);
    assert.match(rulesText, /match \/orders\/\{orderId\}[\s\S]*allow get, list: if isOwner\(\);/);
    assert.match(rulesText, /match \/tracking\/\{trackingHash\}[\s\S]*allow list: if isOwner\(\);/);
    assert.match(rulesText, /match \/paymentSubmissions\/\{trackingHash\}[\s\S]*allow get, list: if isOwner\(\);/);
    assert.match(rulesText, /match \/paymentTrxClaims\/\{claimId\}[\s\S]*allow get, list: if isOwner\(\);/);
    assert.match(rulesText, /match \/appSettings\/\{settingId\}[\s\S]*allow get, list: if isOwner\(\);/);
    assert.match(rulesText, /match \/ownerAudit\/\{auditId\}[\s\S]*allow get, list: if isOwner\(\);/);
  });

  it('keeps tracking documents strictly scrubbed of PII, TrxIDs, wallet numbers, and supplier costs', () => {
    const trackingEntity = blueprint.entities.TrackingRecord;
    assert.ok(trackingEntity);
    const forbiddenFields = [
      'senderPhone',
      'trxId',
      'walletMethod',
      'receivingNumber',
      'supplierCostInr',
      'privateProfitBdt',
      'submissionLock',
      'trackingHash',
      'trackingSecret',
    ];
    for (const f of forbiddenFields) {
      assert.equal(f in trackingEntity.properties, false, `TrackingRecord must not include ${f}`);
      assert.equal(rulesText.includes(`'${f}'`) && rulesText.slice(rulesText.indexOf('function isValidTrackingShape'), rulesText.indexOf('function isValidGuestTrackingCreate')).includes(`'${f}'`), false);
    }
  });

  it('synchronizes entity regex constraints & Dirty Dozen guards into firestore.rules', () => {
    assert.match(rulesText, /\^01\[3-9\]\[0-9\]\{8\}\$/);
    assert.match(rulesText, /\^\[a-f0-9\]\{64\}\$/);
    assert.match(rulesText, /\^\[A-Z0-9_-\]\{6,40\}\$/);
    assert.match(rulesText, /\^\(BKASH\|NAGAD\|UPAY\)_\[A-Z0-9_-\]\{6,40\}\$/);
    assert.match(rulesText, /function guestOrderMatchesCatalog\(data\)/);
    assert.match(rulesText, /function guestOrderMatchesTrackingAfter\(orderId, data\)/);
    assert.match(rulesText, /function guestTrackingMatchesOrderAfter\(trackingHash, data\)/);
    assert.match(rulesText, /function guestPaymentSubmissionLinksValid\(trackingHash, data\)/);
    assert.match(rulesText, /'AWAITING_SUPPLIER_CREDIT'/);
    assert.match(rulesText, /'Awaiting Supplier Credit'/);
    assert.match(rulesText, /data\.liveDispatchEnabled is bool/);
    assert.ok(blueprint.entities.Order.properties.fulfillmentStatus.enum?.includes('AWAITING_SUPPLIER_CREDIT'));
    assert.ok(blueprint.entities.TrackingRecord.properties.fulfillmentLabel.enum?.includes('Awaiting Supplier Credit'));
    assert.match(rulesText, /allow update: if false;/); // paymentTrxClaims & ownerAudit immutable
  });
});
