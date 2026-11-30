import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { dbQuery, mapDatabaseError, withDbTransaction } from '../db/pool.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  calculatePrivateProfitBdt,
  fetchSupplierBalanceInternal,
  guildOrderSchema,
  likesOrderSchema,
  reconcileSupplierOrderInternal,
  submitVerifiedGuildLaunchInternal,
  submitVerifiedLikesOrderInternal,
} from './ffGloryV1.ts';
import {
  getEffectiveCommercialSettings,
  NEUTRAL_TRANSFER_INSTRUCTION,
  requireConfiguredWalletNumber,
  requireRetailPriceBdt,
  WALLET_METHODS,
  type ServiceType,
  type WalletMethod,
} from './paymentConfig.ts';

export function hashTrackingTokenSha256(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function hashSecretWithScrypt(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifySecretWithScrypt(secret: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  const actual = crypto.scryptSync(secret, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function generateReadableId(prefix: string, length: number): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i]! % alphabet.length];
  }
  return `${prefix}-${out}`;
}

export function generateHighEntropyAccessCode(): string {
  // 256 bits (32 random bytes) of cryptographic entropy
  return crypto.randomBytes(32).toString('base64url');
}

// Precomputed dummy scrypt hash so nonexistent Customer ID takes equal verification CPU time
const DUMMY_ACCESS_HASH = hashSecretWithScrypt('archiverplaceoxo-dummy-constant-time-pad');

export const createOrderInputSchema = z
  .object({
    service_type: z.enum(['INSTANT_LIKES', 'GUILD_GLORY']),
    target_id: z.string().trim().min(1).max(32),
    region: z.string().trim().min(2).max(8),
    wallet_method: z.enum(WALLET_METHODS),
    customer_id: z
      .string()
      .trim()
      .regex(/^APO-[A-Z0-9]{4,16}$/, 'Invalid Customer ID format.')
      .optional(),
    access_code: z.string().trim().min(16).max(128).optional(),
    contact_phone: z
      .string()
      .trim()
      .regex(/^01[3-9]\d{8}$/, 'Contact phone must be an 11-digit BD mobile number starting with 01.')
      .optional(),
  })
  .strict();

export const paymentSubmissionInputSchema = z
  .object({
    tracking_token: z.string().trim().min(16).max(128).optional(),
    customer_id: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => /^APO-[A-Z0-9]{4,16}$/.test(v), {
        message: 'Invalid Customer ID format.',
      })
      .optional(),
    access_code: z.string().trim().min(16).max(128).optional(),
    wallet_method: z.enum(WALLET_METHODS),
    sender_number: z
      .string()
      .trim()
      .transform((v) => v.replace(/[\s-]+/g, ''))
      .refine((v) => /^01[3-9]\d{8}$/.test(v), {
        message: 'Enter a valid 11-digit Bangladesh mobile wallet number (01XXXXXXXXX).',
      }),
    trx_id: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, '').toUpperCase())
      .refine((v) => /^[A-Z0-9_-]{6,40}$/.test(v), {
        message: 'Enter a valid Transaction ID (TrxID, 6–40 letters/digits).',
      }),
    note: z.string().trim().max(200).optional(),
  })
  .strict();

export const customerAccessInputSchema = z
  .object({
    customer_id: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => /^APO-[A-Z0-9]{4,16}$/.test(v), {
        message: 'Enter a valid Customer ID (e.g. APO-XXXXXXX).',
      }),
    access_code: z.string().trim().min(16, 'Private access code is required.').max(128),
  })
  .strict();

export interface CustomerOrderView {
  orderCode: string;
  customerId: string | null;
  serviceType: ServiceType;
  targetId: string;
  region: string;
  amountBdt: number;
  walletMethod: WalletMethod | null;
  receivingNumber: string | null;
  senderNumberMasked: string | null;
  trxId: string | null;
  paymentStatus: string;
  providerStatus: string;
  providerOrderId: string | null;
  errorMessageSafe: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderTrackingResponse {
  order: CustomerOrderView;
  oneTimeCustomerCredentials?: {
    customerId: string;
    accessCode: string;
    notice: string;
  } | null;
}

interface OrderDbRow {
  id: string;
  order_code: string;
  customer_id: string | null;
  service_type: ServiceType;
  target_id: string;
  region: string;
  retail_price_bdt: string | number;
  wallet_method: WalletMethod | null;
  receiving_number: string | null;
  sender_number: string | null;
  trx_id: string | null;
  customer_note: string | null;
  rejection_reason: string | null;
  pending_access_code_enc: string | null;
  payment_status: string;
  provider_status: string;
  provider_order_id: string | null;
  provider_request_id: string | null;
  supplier_cost: string | number | null;
  supplier_currency: string | null;
  payment_submitted_at: Date | string | null;
  payment_verified_at: Date | string | null;
  payment_verified_by: string | null;
  provider_submitted_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  error_code: string | null;
  error_message_safe: string | null;
  submission_lock: string | null;
}

function maskPhone(phone: string | null): string | null {
  if (!phone || phone.length < 7) return phone;
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

function toIso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

function mapRowToCustomerView(row: OrderDbRow): CustomerOrderView {
  return {
    orderCode: row.order_code,
    customerId: row.customer_id,
    serviceType: row.service_type,
    targetId: row.target_id,
    region: row.region,
    amountBdt: Number(row.retail_price_bdt),
    walletMethod: row.wallet_method,
    receivingNumber: row.receiving_number,
    senderNumberMasked: maskPhone(row.sender_number),
    trxId: row.trx_id,
    paymentStatus: row.payment_status,
    providerStatus: row.provider_status,
    providerOrderId: row.provider_order_id,
    errorMessageSafe: row.error_message_safe,
    rejectionReason: row.rejection_reason,
    createdAt: toIso(row.created_at) ?? '',
    updatedAt: toIso(row.updated_at) ?? '',
  };
}

function validateServiceTargetAndRegion(
  serviceType: ServiceType,
  targetId: string,
  region: string,
): { targetId: string; region: string } {
  if (serviceType === 'INSTANT_LIKES') {
    const parsed = likesOrderSchema.safeParse({ uid: targetId, region });
    if (!parsed.success) {
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid Free Fire Player UID or region.',
      );
    }
    return { targetId: parsed.data.uid, region: parsed.data.region };
  }

  const parsed = guildOrderSchema.safeParse({ guild_uid: targetId, region });
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid Free Fire Guild ID or region.',
    );
  }
  return { targetId: parsed.data.guild_uid, region: parsed.data.region };
}

export async function createCustomerOrder(rawInput: unknown): Promise<{
  orderCode: string;
  customerId: string;
  oneTimeAccessCode: string | null;
  oneTimeAccessNotice: string | null;
  serviceType: ServiceType;
  targetId: string;
  region: string;
  amountBdt: number;
  walletMethod: WalletMethod;
  receivingNumber: string;
  transferType: string;
  paymentStatus: 'AWAITING_PAYMENT';
  providerStatus: 'NOT_SUBMITTED';
  trackingToken: string;
}> {
  const parsed = createOrderInputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid order parameters.',
    );
  }

  const input = parsed.data;
  const validatedTarget = validateServiceTargetAndRegion(
    input.service_type,
    input.target_id,
    input.region,
  );
  const amountBdt = await requireRetailPriceBdt(input.service_type);
  const receivingNumber = requireConfiguredWalletNumber(input.wallet_method);

  if ((input.customer_id && !input.access_code) || (!input.customer_id && input.access_code)) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      'Provide both your Customer ID and Private Access Code to attach an order to an existing profile.',
    );
  }

  const orderId = crypto.randomUUID();
  const orderCode = generateReadableId('APO-ORD', 8);
  const trackingToken = generateHighEntropyAccessCode();
  const tokenHash = hashTrackingTokenSha256(trackingToken);

  let issuedCustomerId = '';
  let oneTimeAccessCode: string | null = null;

  await withDbTransaction(async (client: PoolClient) => {
    if (input.customer_id && input.access_code) {
      const custRes = await client.query<{ customer_id: string; access_code_hash: string }>(
        'SELECT customer_id, access_code_hash FROM apo_customers WHERE customer_id = $1',
        [input.customer_id.toUpperCase()],
      );
      const custRow = custRes.rows[0];
      if (!custRow) {
        verifySecretWithScrypt(input.access_code, DUMMY_ACCESS_HASH);
        throw new AppError(
          403,
          'FORBIDDEN',
          'Unable to verify access. Customer ID or Private Access Code is incorrect.',
        );
      }
      if (!verifySecretWithScrypt(input.access_code, custRow.access_code_hash)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Unable to verify access. Customer ID or Private Access Code is incorrect.',
        );
      }
      issuedCustomerId = custRow.customer_id;
    } else {
      // Generate Customer ID + Private Access Code immediately at creation (never stored in plaintext)
      issuedCustomerId = generateReadableId('APO', 7);
      const rawAccessCode = generateHighEntropyAccessCode();
      const accessCodeHash = hashSecretWithScrypt(rawAccessCode);
      oneTimeAccessCode = rawAccessCode;

      await client.query(
        `INSERT INTO apo_customers (customer_id, access_code_hash, contact_phone)
         VALUES ($1, $2, $3)`,
        [issuedCustomerId, accessCodeHash, input.contact_phone ?? null],
      );
    }

    await client.query(
      `INSERT INTO apo_orders (
        id, order_code, customer_id, service_type, target_id, region,
        retail_price_bdt, wallet_method, receiving_number,
        payment_status, provider_status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AWAITING_PAYMENT', 'NOT_SUBMITTED')`,
      [
        orderId,
        orderCode,
        issuedCustomerId,
        input.service_type,
        validatedTarget.targetId,
        validatedTarget.region,
        amountBdt,
        input.wallet_method,
        receivingNumber,
      ],
    );

    await client.query(
      `INSERT INTO apo_order_access_tokens (order_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '30 days')`,
      [orderId, tokenHash],
    );
  });

  return {
    orderCode,
    customerId: issuedCustomerId,
    oneTimeAccessCode,
    oneTimeAccessNotice: oneTimeAccessCode
      ? 'Save this Private Access Code now. It is displayed only once and cannot be recovered automatically. Use Customer ID + Private Access Code to submit TrxID and track your orders without an account.'
      : null,
    serviceType: input.service_type,
    targetId: validatedTarget.targetId,
    region: validatedTarget.region,
    amountBdt,
    walletMethod: input.wallet_method,
    receivingNumber,
    transferType: NEUTRAL_TRANSFER_INSTRUCTION,
    paymentStatus: 'AWAITING_PAYMENT',
    providerStatus: 'NOT_SUBMITTED',
    trackingToken,
  };
}

export async function submitOrderPaymentProof(
  orderCodeRaw: string,
  rawInput: unknown,
): Promise<{
  orderCode: string;
  paymentStatus: 'PAYMENT_SUBMITTED';
  providerStatus: 'NOT_SUBMITTED';
  message: string;
}> {
  const orderCode = orderCodeRaw.trim().toUpperCase();
  if (!/^APO-ORD-[A-Z0-9]{6,16}$/.test(orderCode)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Invalid Order Code format.');
  }

  const parsed = paymentSubmissionInputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid payment submission details.',
    );
  }

  const input = parsed.data;
  const hasCustomerCreds = Boolean(input.customer_id && input.access_code);
  const hasTrackingToken = Boolean(input.tracking_token);
  if (!hasCustomerCreds && !hasTrackingToken) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Unable to verify access. Provide your Customer ID + Private Access Code or private Order Tracking Token.',
    );
  }

  const receivingNumber = requireConfiguredWalletNumber(input.wallet_method);

  await withDbTransaction(async (client: PoolClient) => {
    let row: OrderDbRow | undefined;

    if (hasTrackingToken && input.tracking_token) {
      const tokenHash = hashTrackingTokenSha256(input.tracking_token);
      const orderRes = await client.query<OrderDbRow>(
        `SELECT o.*
         FROM apo_orders o
         INNER JOIN apo_order_access_tokens t ON t.order_id = o.id
         WHERE o.order_code = $1
           AND t.token_hash = $2
           AND (t.expires_at IS NULL OR t.expires_at > NOW())
         FOR UPDATE OF o`,
        [orderCode, tokenHash],
      );
      row = orderRes.rows[0];
    }

    if (!row && hasCustomerCreds && input.customer_id && input.access_code) {
      const custRes = await client.query<{ customer_id: string; access_code_hash: string }>(
        'SELECT customer_id, access_code_hash FROM apo_customers WHERE customer_id = $1',
        [input.customer_id],
      );
      const custRow = custRes.rows[0];
      if (!custRow) {
        verifySecretWithScrypt(input.access_code, DUMMY_ACCESS_HASH);
        throw new AppError(403, 'FORBIDDEN', 'Unable to verify access.');
      }
      if (!verifySecretWithScrypt(input.access_code, custRow.access_code_hash)) {
        throw new AppError(403, 'FORBIDDEN', 'Unable to verify access.');
      }
      const orderRes = await client.query<OrderDbRow>(
        `SELECT * FROM apo_orders
         WHERE order_code = $1 AND customer_id = $2
         FOR UPDATE`,
        [orderCode, custRow.customer_id],
      );
      row = orderRes.rows[0];
    }

    if (!row) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Unable to verify access. Order reference or credentials are invalid.',
      );
    }

    if (row.payment_status !== 'AWAITING_PAYMENT') {
      throw new AppError(
        409,
        'CONFLICT',
        `Payment proof has already been submitted or processed for this order (current status: ${row.payment_status}).`,
      );
    }

    // Check duplicate TrxID explicitly for a clear conflict message before UPDATE (per wallet method)
    const dupCheck = await client.query<{ order_code: string }>(
      `SELECT order_code FROM apo_orders
       WHERE wallet_method = $1 AND UPPER(TRIM(trx_id)) = $2 AND id <> $3
       LIMIT 1`,
      [input.wallet_method, input.trx_id, row.id],
    );
    if (dupCheck.rows.length > 0) {
      throw new AppError(
        409,
        'CONFLICT',
        'This Transaction ID (TrxID) has already been submitted for another order on this wallet method.',
      );
    }

    await client.query(
      `UPDATE apo_orders
       SET wallet_method = $1,
           receiving_number = $2,
           sender_number = $3,
           trx_id = $4,
           customer_note = $5,
           payment_status = 'PAYMENT_SUBMITTED',
           payment_submitted_at = NOW(),
           updated_at = NOW()
       WHERE id = $6`,
      [
        input.wallet_method,
        receivingNumber,
        input.sender_number,
        input.trx_id,
        input.note ?? null,
        row.id,
      ],
    );
  });

  return {
    orderCode,
    paymentStatus: 'PAYMENT_SUBMITTED',
    providerStatus: 'NOT_SUBMITTED',
    message: 'Payment submitted — waiting for owner verification.',
  };
}

export async function getOrderStatusByTrackingToken(
  orderCodeRaw: string,
  trackingTokenRaw: string,
): Promise<OrderTrackingResponse> {
  const orderCode = orderCodeRaw.trim().toUpperCase();
  const trackingToken = trackingTokenRaw.trim();
  if (!/^APO-ORD-[A-Z0-9]{6,16}$/.test(orderCode) || trackingToken.length < 16) {
    throw new AppError(403, 'FORBIDDEN', 'Unable to verify access.');
  }

  const tokenHash = hashTrackingTokenSha256(trackingToken);

  const res = await dbQuery<OrderDbRow>(
    `SELECT o.*
     FROM apo_orders o
     INNER JOIN apo_order_access_tokens t ON t.order_id = o.id
     WHERE o.order_code = $1
       AND t.token_hash = $2
       AND (t.expires_at IS NULL OR t.expires_at > NOW())`,
    [orderCode, tokenHash],
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppError(403, 'FORBIDDEN', 'Unable to verify access.');
  }

  return {
    order: mapRowToCustomerView(row),
    oneTimeCustomerCredentials: null,
  };
}

export async function getCustomerOrdersByAccessCode(rawInput: unknown): Promise<{
  customerId: string;
  orders: CustomerOrderView[];
}> {
  const parsed = customerAccessInputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Both Customer ID and Private Access Code are required.',
    );
  }

  const { customer_id: customerId, access_code: accessCode } = parsed.data;
  const custRes = await dbQuery<{ customer_id: string; access_code_hash: string }>(
    'SELECT customer_id, access_code_hash FROM apo_customers WHERE customer_id = $1',
    [customerId],
  );

  const custRow = custRes.rows[0];
  if (!custRow) {
    verifySecretWithScrypt(accessCode, DUMMY_ACCESS_HASH);
    throw new AppError(403, 'FORBIDDEN', 'Unable to verify access.');
  }

  if (!verifySecretWithScrypt(accessCode, custRow.access_code_hash)) {
    throw new AppError(403, 'FORBIDDEN', 'Unable to verify access.');
  }

  const ordersRes = await dbQuery<OrderDbRow>(
    'SELECT * FROM apo_orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100',
    [custRow.customer_id],
  );

  return {
    customerId: custRow.customer_id,
    orders: ordersRes.rows.map(mapRowToCustomerView),
  };
}

// --- OWNER-ONLY OPERATIONS ---

export interface OwnerOrderDetailView {
  id: string;
  orderCode: string;
  customerId: string | null;
  serviceType: ServiceType;
  targetId: string;
  region: string;
  retailPriceBdt: number;
  walletMethod: WalletMethod | null;
  receivingNumber: string | null;
  senderNumber: string | null;
  trxId: string | null;
  customerNote: string | null;
  rejectionReason: string | null;
  paymentStatus: string;
  providerStatus: string;
  providerOrderId: string | null;
  providerRequestId: string | null;
  supplierCost: number | null;
  supplierCurrency: string | null;
  privateProfitBdt: number | null;
  paymentSubmittedAt: string | null;
  paymentVerifiedAt: string | null;
  paymentVerifiedBy: string | null;
  providerSubmittedAt: string | null;
  errorCode: string | null;
  errorMessageSafe: string | null;
  createdAt: string;
  updatedAt: string;
}

async function mapRowToOwnerView(row: OrderDbRow, inrToBdtRate: number): Promise<OwnerOrderDetailView> {
  const retailBdt = Number(row.retail_price_bdt);
  const supCost = row.supplier_cost !== null ? Number(row.supplier_cost) : null;
  let privateProfitBdt: number | null = null;
  if (supCost !== null) {
    if (row.supplier_currency === 'BDT') {
      privateProfitBdt = Number((retailBdt - supCost).toFixed(2));
    } else {
      privateProfitBdt = calculatePrivateProfitBdt(retailBdt, supCost, 0).profitBdt;
      void inrToBdtRate;
    }
  }

  return {
    id: row.id,
    orderCode: row.order_code,
    customerId: row.customer_id,
    serviceType: row.service_type,
    targetId: row.target_id,
    region: row.region,
    retailPriceBdt: retailBdt,
    walletMethod: row.wallet_method,
    receivingNumber: row.receiving_number,
    senderNumber: row.sender_number,
    trxId: row.trx_id,
    customerNote: row.customer_note,
    rejectionReason: row.rejection_reason,
    paymentStatus: row.payment_status,
    providerStatus: row.provider_status,
    providerOrderId: row.provider_order_id,
    providerRequestId: row.provider_request_id,
    supplierCost: supCost,
    supplierCurrency: row.supplier_currency,
    privateProfitBdt,
    paymentSubmittedAt: toIso(row.payment_submitted_at),
    paymentVerifiedAt: toIso(row.payment_verified_at),
    paymentVerifiedBy: row.payment_verified_by,
    providerSubmittedAt: toIso(row.provider_submitted_at),
    errorCode: row.error_code,
    errorMessageSafe: row.error_message_safe,
    createdAt: toIso(row.created_at) ?? '',
    updatedAt: toIso(row.updated_at) ?? '',
  };
}

export interface OwnerOrdersFilter {
  status?: string;
  service?: string;
  wallet?: string;
  search?: string;
  fromDate?: string;
  toDate?: string;
}

export async function listOrdersForOwner(
  filterOrStatus?: string | OwnerOrdersFilter,
): Promise<OwnerOrderDetailView[]> {
  const filter: OwnerOrdersFilter =
    typeof filterOrStatus === 'string' ? { status: filterOrStatus } : (filterOrStatus ?? {});
  const settings = await getEffectiveCommercialSettings();

  const clauses: string[] = [];
  const params: unknown[] = [];

  const statusVal = filter.status?.trim().toUpperCase();
  if (statusVal && statusVal !== 'ALL') {
    params.push(statusVal);
    clauses.push(`(payment_status = $${params.length} OR provider_status = $${params.length})`);
  }

  const serviceVal = filter.service?.trim().toUpperCase();
  if (serviceVal && serviceVal !== 'ALL' && (serviceVal === 'INSTANT_LIKES' || serviceVal === 'GUILD_GLORY')) {
    params.push(serviceVal);
    clauses.push(`service_type = $${params.length}`);
  }

  const walletVal = filter.wallet?.trim().toUpperCase();
  if (walletVal && walletVal !== 'ALL' && (walletVal === 'BKASH' || walletVal === 'NAGAD' || walletVal === 'UPAY')) {
    params.push(walletVal);
    clauses.push(`wallet_method = $${params.length}`);
  }

  const searchVal = filter.search?.trim();
  if (searchVal) {
    params.push(`%${searchVal}%`);
    const pIdx = `$${params.length}`;
    clauses.push(
      `(order_code ILIKE ${pIdx} OR COALESCE(customer_id, '') ILIKE ${pIdx} OR target_id ILIKE ${pIdx} OR COALESCE(sender_number, '') ILIKE ${pIdx} OR COALESCE(trx_id, '') ILIKE ${pIdx})`,
    );
  }

  if (filter.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.fromDate.trim())) {
    params.push(`${filter.fromDate.trim()}T00:00:00Z`);
    clauses.push(`created_at >= $${params.length}::timestamptz`);
  }

  if (filter.toDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.toDate.trim())) {
    params.push(`${filter.toDate.trim()}T23:59:59.999Z`);
    clauses.push(`created_at <= $${params.length}::timestamptz`);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await dbQuery<OrderDbRow>(
    `SELECT * FROM apo_orders
     ${whereSql}
     ORDER BY
       CASE WHEN payment_status = 'PAYMENT_SUBMITTED' THEN 0
            WHEN payment_status = 'UNDER_REVIEW' OR provider_status IN ('SUPPLIER_UNKNOWN', 'UNDER_REVIEW') THEN 1
            WHEN payment_status = 'AWAITING_PAYMENT' THEN 2
            ELSE 3 END,
       created_at DESC
     LIMIT 150`,
    params,
  );

  return Promise.all(res.rows.map((r) => mapRowToOwnerView(r, settings.inrToBdtRate)));
}

export async function getOrderDetailForOwner(orderIdOrCode: string): Promise<{
  order: OwnerOrderDetailView;
  auditLogs: Array<{
    id: number;
    ownerUsername: string;
    action: string;
    safeMetadata: unknown;
    createdAt: string;
  }>;
}> {
  const key = orderIdOrCode.trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
  const res = await dbQuery<OrderDbRow>(
    isUuid
      ? 'SELECT * FROM apo_orders WHERE id = $1 LIMIT 1'
      : 'SELECT * FROM apo_orders WHERE order_code = $1 LIMIT 1',
    [isUuid ? key : key.toUpperCase()],
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  }

  const auditRes = await dbQuery<{
    id: string;
    owner_username: string;
    action: string;
    safe_metadata: unknown;
    created_at: Date | string;
  }>(
    'SELECT id, owner_username, action, safe_metadata, created_at FROM apo_owner_audit WHERE order_id = $1 ORDER BY created_at DESC LIMIT 50',
    [row.id],
  );

  const settings = await getEffectiveCommercialSettings();
  return {
    order: await mapRowToOwnerView(row, settings.inrToBdtRate),
    auditLogs: auditRes.rows.map((a) => ({
      id: Number(a.id),
      ownerUsername: a.owner_username,
      action: a.action,
      safeMetadata: a.safe_metadata,
      createdAt: toIso(a.created_at) ?? '',
    })),
  };
}

export const approveOrderSchema = z
  .object({
    confirmedInWallet: z.literal(true, {
      error: 'Confirm that you inspected your wallet app and saw the real incoming transaction.',
    }),
    confirmedExactAmount: z.literal(true, {
      error: 'Confirm that the received BDT amount matches the order total.',
    }),
    confirmedTrxIdUnique: z.literal(true, {
      error: 'Confirm the wallet method, destination number, sender, and TrxID match.',
    }),
  })
  .strict();

export interface FulfillmentProviderDeps {
  submitLikes: typeof submitVerifiedLikesOrderInternal;
  submitGuild: typeof submitVerifiedGuildLaunchInternal;
  reconcile?: typeof reconcileSupplierOrderInternal;
}

const DEFAULT_FULFILLMENT_DEPS: FulfillmentProviderDeps = {
  submitLikes: submitVerifiedLikesOrderInternal,
  submitGuild: submitVerifiedGuildLaunchInternal,
  reconcile: reconcileSupplierOrderInternal,
};

function mapServiceStatusToDbProviderStatus(status: string): string {
  const lower = status.trim().toLowerCase();
  if (lower === 'running') return 'RUNNING';
  if (lower === 'completed') return 'COMPLETED';
  if (lower === 'processing') return 'PROCESSING';
  if (lower === 'failed') return 'FAILED';
  if (lower === 'supplier unknown' || lower === 'supplier_unknown') return 'SUPPLIER_UNKNOWN';
  return 'SUPPLIER_UNKNOWN';
}

export async function approveAndProcessOrder(
  orderIdOrCode: string,
  ownerUsername: string,
  rawAttestation: unknown,
  deps: FulfillmentProviderDeps = DEFAULT_FULFILLMENT_DEPS,
): Promise<{
  order: OwnerOrderDetailView;
  issuedCustomerId: string;
}> {
  const parsedAttestation = approveOrderSchema.safeParse(rawAttestation ?? {});
  if (!parsedAttestation.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsedAttestation.error.issues[0]?.message ?? 'Owner verification checklist must be completed before approval.',
    );
  }

  const key = orderIdOrCode.trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
  const submissionLock = crypto.randomUUID();

  // Phase 1: Atomic DB verification, customer ID fallback guarantee, and conditional SUBMITTING lock
  const lockedOrder = await withDbTransaction(async (client: PoolClient) => {
    const res = await client.query<OrderDbRow>(
      isUuid
        ? 'SELECT * FROM apo_orders WHERE id = $1 FOR UPDATE'
        : 'SELECT * FROM apo_orders WHERE order_code = $1 FOR UPDATE',
      [isUuid ? key : key.toUpperCase()],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found.');
    }

    if (row.payment_status !== 'PAYMENT_SUBMITTED') {
      throw new AppError(
        409,
        'CONFLICT',
        `Order cannot be approved from current payment state (${row.payment_status}).`,
      );
    }

    if (row.provider_status !== 'NOT_SUBMITTED' || row.submission_lock !== null || row.provider_order_id) {
      throw new AppError(
        409,
        'CONFLICT',
        'Order has already been locked or submitted to FF GLORY.',
      );
    }

    if (!row.wallet_method || !row.trx_id || !row.sender_number || !row.receiving_number) {
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        'Order is missing wallet method, sender number, or TrxID.',
      );
    }

    const expectedReceiving = requireConfiguredWalletNumber(row.wallet_method);
    if (row.receiving_number !== expectedReceiving) {
      throw new AppError(
        409,
        'CONFLICT',
        'Order destination wallet number does not match current configured receiving number.',
      );
    }

    // Re-check effective retail price snapshot so stale price orders never auto-submit
    const currentEffectivePrice = await requireRetailPriceBdt(row.service_type);
    if (Math.abs(Number(row.retail_price_bdt) - currentEffectivePrice) > 0.01) {
      throw new AppError(
        409,
        'CONFLICT',
        `Order price snapshot (৳${Number(row.retail_price_bdt)}) differs from current configured price (৳${currentEffectivePrice}). Review manually.`,
      );
    }

    // Ensure duplicate TrxID is impossible per wallet method
    const dupRes = await client.query<{ id: string }>(
      `SELECT id FROM apo_orders
       WHERE wallet_method = $1 AND UPPER(TRIM(trx_id)) = UPPER(TRIM($2)) AND id <> $3
       LIMIT 1`,
      [row.wallet_method, row.trx_id, row.id],
    );
    if (dupRes.rows.length > 0) {
      throw new AppError(409, 'CONFLICT', 'Duplicate TrxID detected across orders.');
    }

    let customerId = row.customer_id;
    if (!customerId) {
      customerId = generateReadableId('APO', 7);
      const fallbackCode = generateHighEntropyAccessCode();
      await client.query(
        `INSERT INTO apo_customers (customer_id, access_code_hash)
         VALUES ($1, $2)`,
        [customerId, hashSecretWithScrypt(fallbackCode)],
      );
    }

    // Conditional claim ensures only one concurrent caller can win the lock
    const lockRes = await client.query(
      `UPDATE apo_orders
       SET customer_id = $1,
           payment_status = 'PAYMENT_VERIFIED',
           payment_verified_by = $2,
           payment_verified_at = NOW(),
           provider_status = 'PROCESSING',
           submission_lock = $3,
           updated_at = NOW()
       WHERE id = $4
         AND payment_status = 'PAYMENT_SUBMITTED'
         AND provider_status = 'NOT_SUBMITTED'
         AND submission_lock IS NULL`,
      [customerId, ownerUsername, submissionLock, row.id],
    );

    if (lockRes.rowCount === 0) {
      throw new AppError(409, 'CONFLICT', 'Concurrent order approval blocked; order was already claimed.');
    }

    await client.query(
      `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
       VALUES ($1, 'APPROVE_AND_PROCESS', $2, $3::jsonb)`,
      [
        ownerUsername,
        row.id,
        JSON.stringify({
          orderCode: row.order_code,
          serviceType: row.service_type,
          amountBdt: Number(row.retail_price_bdt),
          walletMethod: row.wallet_method,
          customerId,
        }),
      ],
    );

    return {
      ...row,
      customer_id: customerId,
      payment_status: 'PAYMENT_VERIFIED',
      provider_status: 'PROCESSING',
    };
  });

  // Phase 2: Dispatch exactly ONCE to shared FF GLORY backend client (ff-glory.xyz)
  try {
    if (lockedOrder.service_type === 'INSTANT_LIKES') {
      const validated = likesOrderSchema.parse({
        uid: lockedOrder.target_id,
        region: lockedOrder.region,
      });
      const result = await deps.submitLikes(validated, {
        verified: true,
        paymentReference: `${lockedOrder.wallet_method}:${lockedOrder.trx_id}`,
        internalOrderId: lockedOrder.id,
      });
      const mappedStatus = mapServiceStatusToDbProviderStatus(result.status);
      const safeUnknownNote =
        mappedStatus === 'SUPPLIER_UNKNOWN'
          ? 'Needs supplier reconciliation — supplier response was uncertain. Reconcile before taking action.'
          : null;

      await dbQuery(
        `UPDATE apo_orders
         SET provider_status = $1,
             provider_order_id = $2,
             provider_request_id = $3,
             supplier_cost = $4,
             supplier_currency = $5,
             provider_submitted_at = NOW(),
             error_code = $6,
             error_message_safe = $7,
             updated_at = NOW()
         WHERE id = $8`,
        [
          mappedStatus,
          result.orderId,
          result.requestId,
          result.privateSupplierCost ?? null,
          result.privateSupplierCurrency ?? null,
          mappedStatus === 'SUPPLIER_UNKNOWN' ? 'SUPPLIER_UNKNOWN' : null,
          safeUnknownNote,
          lockedOrder.id,
        ],
      );
      await dbQuery(
        `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
         VALUES ($1, 'SUPPLIER_DISPATCH_RESULT', $2, $3::jsonb)`,
        [
          ownerUsername,
          lockedOrder.id,
          JSON.stringify({
            providerStatus: mappedStatus,
            providerOrderId: result.orderId,
            requestId: result.requestId,
          }),
        ],
      );
    } else {
      const validated = guildOrderSchema.parse({
        guild_uid: lockedOrder.target_id,
        region: lockedOrder.region,
      });
      const result = await deps.submitGuild(validated, {
        verified: true,
        paymentReference: `${lockedOrder.wallet_method}:${lockedOrder.trx_id}`,
        internalOrderId: lockedOrder.id,
      });
      const mappedStatus = mapServiceStatusToDbProviderStatus(result.status);
      const safeUnknownNote =
        mappedStatus === 'SUPPLIER_UNKNOWN'
          ? 'Needs supplier reconciliation — supplier response was uncertain. Reconcile before taking action.'
          : null;

      await dbQuery(
        `UPDATE apo_orders
         SET provider_status = $1,
             provider_order_id = $2,
             provider_request_id = $3,
             supplier_cost = $4,
             supplier_currency = $5,
             provider_submitted_at = NOW(),
             error_code = $6,
             error_message_safe = $7,
             updated_at = NOW()
         WHERE id = $8`,
        [
          mappedStatus,
          result.orderId,
          result.requestId,
          result.privateSupplierCost ?? null,
          result.privateSupplierCurrency ?? null,
          mappedStatus === 'SUPPLIER_UNKNOWN' ? 'SUPPLIER_UNKNOWN' : null,
          safeUnknownNote,
          lockedOrder.id,
        ],
      );
      await dbQuery(
        `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
         VALUES ($1, 'SUPPLIER_DISPATCH_RESULT', $2, $3::jsonb)`,
        [
          ownerUsername,
          lockedOrder.id,
          JSON.stringify({
            providerStatus: mappedStatus,
            providerOrderId: result.orderId,
            requestId: result.requestId,
          }),
        ],
      );
    }
  } catch (err) {
    const appErr =
      err instanceof AppError
        ? err
        : new AppError(502, 'PROVIDER_UNAVAILABLE', 'Supplier request did not complete cleanly.');

    // Only explicit pre-acceptance rejections become FAILED; network/5xx ambiguity becomes SUPPLIER_UNKNOWN
    const isExplicitPreAcceptReject =
      appErr.code === 'VALIDATION_ERROR' ||
      appErr.code === 'PROVIDER_AUTH_ERROR' ||
      appErr.code === 'INSUFFICIENT_CREDITS' ||
      appErr.code === 'BAD_REQUEST' ||
      appErr.code === 'NOT_CONFIGURED';

    const nextProviderStatus = isExplicitPreAcceptReject ? 'FAILED' : 'SUPPLIER_UNKNOWN';

    await dbQuery(
      `UPDATE apo_orders
       SET provider_status = $1,
           error_code = $2,
           error_message_safe = $3,
           updated_at = NOW()
       WHERE id = $4`,
      [nextProviderStatus, appErr.code, appErr.message, lockedOrder.id],
    );

    await dbQuery(
      `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
       VALUES ($1, 'SUPPLIER_DISPATCH_ERROR', $2, $3::jsonb)`,
      [
        ownerUsername,
        lockedOrder.id,
        JSON.stringify({ providerStatus: nextProviderStatus, errorCode: appErr.code }),
      ],
    );
  }

  const updated = await getOrderDetailForOwner(lockedOrder.id);
  return {
    order: updated.order,
    issuedCustomerId: lockedOrder.customer_id!,
  };
}

export async function reconcileOrderWithSupplier(
  orderIdOrCode: string,
  ownerUsername: string,
  reconcileFn: typeof reconcileSupplierOrderInternal = reconcileSupplierOrderInternal,
): Promise<OwnerOrderDetailView> {
  const key = orderIdOrCode.trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
  const res = await dbQuery<OrderDbRow>(
    isUuid
      ? 'SELECT * FROM apo_orders WHERE id = $1 LIMIT 1'
      : 'SELECT * FROM apo_orders WHERE order_code = $1 LIMIT 1',
    [isUuid ? key : key.toUpperCase()],
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  if (row.payment_status !== 'PAYMENT_VERIFIED') {
    throw new AppError(409, 'CONFLICT', 'Only verified paid orders can be reconciled against supplier.');
  }

  const rec = await reconcileFn(row.service_type, row.target_id, row.region);
  const nextStatus = rec.found ? mapServiceStatusToDbProviderStatus(rec.status) : row.provider_status;

  await withDbTransaction(async (client: PoolClient) => {
    if (rec.found && rec.orderId) {
      await client.query(
        `UPDATE apo_orders
         SET provider_status = $1,
             provider_order_id = COALESCE(provider_order_id, $2),
             error_code = NULL,
             error_message_safe = NULL,
             updated_at = NOW()
         WHERE id = $3`,
        [nextStatus, rec.orderId, row.id],
      );
    }

    await client.query(
      `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
       VALUES ($1, 'SUPPLIER_RECONCILE', $2, $3::jsonb)`,
      [
        ownerUsername,
        row.id,
        JSON.stringify({ found: rec.found, reconciledStatus: nextStatus, orderId: rec.orderId }),
      ],
    );
  });

  return (await getOrderDetailForOwner(row.id)).order;
}

export const rejectOrderSchema = z
  .object({
    reason: z.string().trim().min(3, 'Enter a short rejection reason (min 3 characters).').max(300),
  })
  .strict();

export async function rejectOrderPayment(
  orderIdOrCode: string,
  ownerUsername: string,
  rawBody: unknown,
): Promise<OwnerOrderDetailView> {
  const parsed = rejectOrderSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Rejection reason is required.',
    );
  }

  const key = orderIdOrCode.trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);

  const updatedId = await withDbTransaction(async (client: PoolClient) => {
    const res = await client.query<OrderDbRow>(
      isUuid
        ? 'SELECT * FROM apo_orders WHERE id = $1 FOR UPDATE'
        : 'SELECT * FROM apo_orders WHERE order_code = $1 FOR UPDATE',
      [isUuid ? key : key.toUpperCase()],
    );
    const row = res.rows[0];
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Order not found.');

    if (row.payment_status === 'PAYMENT_VERIFIED') {
      throw new AppError(
        409,
        'CONFLICT',
        'Verified paid orders cannot be rejected back to unpaid.',
      );
    }

    await client.query(
      `UPDATE apo_orders
       SET payment_status = 'REJECTED',
           rejection_reason = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [parsed.data.reason, row.id],
    );

    await client.query(
      `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
       VALUES ($1, 'REJECT_PAYMENT', $2, $3::jsonb)`,
      [ownerUsername, row.id, JSON.stringify({ reason: parsed.data.reason })],
    );

    return row.id;
  });

  return (await getOrderDetailForOwner(updatedId)).order;
}

export async function markOrderUnderReview(
  orderIdOrCode: string,
  ownerUsername: string,
  reason?: string,
): Promise<OwnerOrderDetailView> {
  const key = orderIdOrCode.trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);

  const updatedId = await withDbTransaction(async (client: PoolClient) => {
    const res = await client.query<OrderDbRow>(
      isUuid
        ? 'SELECT * FROM apo_orders WHERE id = $1 FOR UPDATE'
        : 'SELECT * FROM apo_orders WHERE order_code = $1 FOR UPDATE',
      [isUuid ? key : key.toUpperCase()],
    );
    const row = res.rows[0];
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Order not found.');

    await client.query(
      `UPDATE apo_orders
       SET payment_status = CASE WHEN payment_status = 'PAYMENT_VERIFIED' THEN payment_status ELSE 'UNDER_REVIEW' END,
           provider_status = CASE WHEN payment_status = 'PAYMENT_VERIFIED' THEN 'SUPPLIER_UNKNOWN' ELSE provider_status END,
           error_message_safe = COALESCE($1, error_message_safe),
           updated_at = NOW()
       WHERE id = $2`,
      [reason?.trim() ? reason.trim().slice(0, 300) : null, row.id],
    );

    await client.query(
      `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
       VALUES ($1, 'MARK_UNDER_REVIEW', $2, $3::jsonb)`,
      [ownerUsername, row.id, JSON.stringify({ note: reason?.trim() || null })],
    );

    return row.id;
  });

  return (await getOrderDetailForOwner(updatedId)).order;
}

export async function resetCustomerAccessCodeByOwner(
  orderIdOrCode: string,
  ownerUsername: string,
): Promise<{ customerId: string; newAccessCode: string }> {
  const key = orderIdOrCode.trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);

  return withDbTransaction(async (client: PoolClient) => {
    const res = await client.query<OrderDbRow>(
      isUuid
        ? 'SELECT * FROM apo_orders WHERE id = $1 FOR UPDATE'
        : 'SELECT * FROM apo_orders WHERE order_code = $1 FOR UPDATE',
      [isUuid ? key : key.toUpperCase()],
    );
    const row = res.rows[0];
    if (!row || !row.customer_id) {
      throw new AppError(404, 'NOT_FOUND', 'Customer ID is not yet issued for this order.');
    }

    const newAccessCode = generateHighEntropyAccessCode();
    const newHash = hashSecretWithScrypt(newAccessCode);

    await client.query(
      `UPDATE apo_customers
       SET access_code_hash = $1, updated_at = NOW()
       WHERE customer_id = $2`,
      [newHash, row.customer_id],
    );

    await client.query(
      `UPDATE apo_orders SET pending_access_code_enc = NULL WHERE customer_id = $1`,
      [row.customer_id],
    );

    await client.query(
      `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
       VALUES ($1, 'RESET_CUSTOMER_ACCESS_CODE', $2, $3::jsonb)`,
      [ownerUsername, row.id, JSON.stringify({ customerId: row.customer_id })],
    );

    return {
      customerId: row.customer_id,
      newAccessCode,
    };
  });
}

export async function listOwnerAuditLogs(limit = 50): Promise<
  Array<{
    id: number;
    ownerUsername: string;
    action: string;
    orderId: string | null;
    safeMetadata: unknown;
    createdAt: string;
  }>
> {
  const safeLimit = Math.min(200, Math.max(1, limit));
  const auditRes = await dbQuery<{
    id: string;
    owner_username: string;
    action: string;
    order_id: string | null;
    safe_metadata: unknown;
    created_at: Date | string;
  }>(
    'SELECT id, owner_username, action, order_id, safe_metadata, created_at FROM apo_owner_audit ORDER BY created_at DESC LIMIT $1',
    [safeLimit],
  );

  return auditRes.rows.map((a) => ({
    id: Number(a.id),
    ownerUsername: a.owner_username,
    action: a.action,
    orderId: a.order_id,
    safeMetadata: a.safe_metadata,
    createdAt: toIso(a.created_at) ?? '',
  }));
}

export async function getOwnerDashboardSummary(): Promise<{
  counts: {
    awaitingPayment: number;
    paymentSubmitted: number;
    paymentVerified: number;
    rejected: number;
    likesTotal: number;
    guildTotal: number;
    processingCount: number;
    runningCount: number;
    completedCount: number;
    underReviewOrFailed: number;
  };
  financials: {
    verifiedRevenueBdt: number;
    confirmedSupplierCostBdt: number | null;
    confirmedGrossProfitBdt: number | null;
    inrToBdtPlanningRate: number;
  };
  supplierWallet: {
    balance: number | null;
    currency: string | null;
    error: string | null;
  };
  recentAudit: Array<{
    id: number;
    ownerUsername: string;
    action: string;
    orderId: string | null;
    safeMetadata: unknown;
    createdAt: string;
  }>;
}> {
  const settings = await getEffectiveCommercialSettings();

  const statsRes = await dbQuery<{
    awaiting_payment: string;
    payment_submitted: string;
    payment_verified: string;
    rejected: string;
    likes_total: string;
    guild_total: string;
    processing_count: string;
    running_count: string;
    completed_count: string;
    attention_total: string;
    verified_revenue_bdt: string | null;
    confirmed_supplier_cost_raw: string | null;
  }>(`
    SELECT
      COUNT(*) FILTER (WHERE payment_status = 'AWAITING_PAYMENT') AS awaiting_payment,
      COUNT(*) FILTER (WHERE payment_status = 'PAYMENT_SUBMITTED') AS payment_submitted,
      COUNT(*) FILTER (WHERE payment_status = 'PAYMENT_VERIFIED') AS payment_verified,
      COUNT(*) FILTER (WHERE payment_status = 'REJECTED') AS rejected,
      COUNT(*) FILTER (WHERE service_type = 'INSTANT_LIKES') AS likes_total,
      COUNT(*) FILTER (WHERE service_type = 'GUILD_GLORY') AS guild_total,
      COUNT(*) FILTER (WHERE provider_status = 'PROCESSING') AS processing_count,
      COUNT(*) FILTER (WHERE provider_status = 'RUNNING') AS running_count,
      COUNT(*) FILTER (WHERE provider_status = 'COMPLETED') AS completed_count,
      COUNT(*) FILTER (
        WHERE payment_status = 'UNDER_REVIEW'
           OR provider_status IN ('SUPPLIER_UNKNOWN', 'UNDER_REVIEW', 'FAILED')
      ) AS attention_total,
      COALESCE(SUM(retail_price_bdt) FILTER (WHERE payment_status = 'PAYMENT_VERIFIED'), 0) AS verified_revenue_bdt,
      SUM(
        CASE WHEN supplier_cost IS NOT NULL AND supplier_currency = 'BDT' THEN supplier_cost
             WHEN supplier_cost IS NOT NULL THEN supplier_cost * $1
             ELSE NULL END
      ) AS confirmed_supplier_cost_raw
    FROM apo_orders
  `, [settings.inrToBdtRate]);

  const row = statsRes.rows[0];
  const verifiedRevenueBdt = Number(row?.verified_revenue_bdt ?? 0);
  const confirmedSupplierCostBdt =
    row?.confirmed_supplier_cost_raw !== null && row?.confirmed_supplier_cost_raw !== undefined
      ? Number(Number(row.confirmed_supplier_cost_raw).toFixed(2))
      : null;

  const confirmedGrossProfitBdt =
    confirmedSupplierCostBdt !== null
      ? Number((verifiedRevenueBdt - confirmedSupplierCostBdt).toFixed(2))
      : null;

  let supplierWallet: { balance: number | null; currency: string | null; error: string | null } = {
    balance: null,
    currency: null,
    error: null,
  };
  try {
    const bal = await fetchSupplierBalanceInternal();
    supplierWallet = { balance: bal.balance, currency: bal.currency, error: null };
  } catch (err) {
    supplierWallet = {
      balance: null,
      currency: null,
      error: err instanceof Error ? err.message : 'Unable to fetch FF GLORY balance.',
    };
  }

  const recentAudit = await listOwnerAuditLogs(30);

  return {
    counts: {
      awaitingPayment: Number(row?.awaiting_payment ?? 0),
      paymentSubmitted: Number(row?.payment_submitted ?? 0),
      paymentVerified: Number(row?.payment_verified ?? 0),
      rejected: Number(row?.rejected ?? 0),
      likesTotal: Number(row?.likes_total ?? 0),
      guildTotal: Number(row?.guild_total ?? 0),
      processingCount: Number(row?.processing_count ?? 0),
      runningCount: Number(row?.running_count ?? 0),
      completedCount: Number(row?.completed_count ?? 0),
      underReviewOrFailed: Number(row?.attention_total ?? 0),
    },
    financials: {
      verifiedRevenueBdt,
      confirmedSupplierCostBdt,
      confirmedGrossProfitBdt,
      inrToBdtPlanningRate: settings.inrToBdtRate,
    },
    supplierWallet,
    recentAudit,
  };
}

export const updateOwnerSettingsSchema = z
  .object({
    likesPriceBdt: z.number().finite().positive().max(100_000),
    guildPriceBdt: z.number().finite().positive().max(100_000),
    likesEnabled: z.boolean(),
    guildEnabled: z.boolean(),
  })
  .strict();

export async function updateOwnerCommercialSettings(
  ownerUsername: string,
  rawBody: unknown,
) {
  const parsed = updateOwnerSettingsSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid price or service flag settings.',
    );
  }

  const { likesPriceBdt, guildPriceBdt, likesEnabled, guildEnabled } = parsed.data;
  const roundedLikes = Math.round(likesPriceBdt * 100) / 100;
  const roundedGuild = Math.round(guildPriceBdt * 100) / 100;

  await withDbTransaction(async (client: PoolClient) => {
    const entries: Array<[string, string]> = [
      ['likes_price_bdt', String(roundedLikes)],
      ['guild_price_bdt', String(roundedGuild)],
      ['likes_enabled', String(likesEnabled)],
      ['guild_enabled', String(guildEnabled)],
    ];

    for (const [k, v] of entries) {
      await client.query(
        `INSERT INTO apo_owner_settings (setting_key, setting_value, updated_by, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (setting_key)
         DO UPDATE SET setting_value = EXCLUDED.setting_value,
                       updated_by = EXCLUDED.updated_by,
                       updated_at = NOW()`,
        [k, v, ownerUsername],
      );
    }

    await client.query(
      `INSERT INTO apo_owner_audit (owner_username, action, order_id, safe_metadata)
       VALUES ($1, 'SETTINGS_UPDATE', NULL, $2::jsonb)`,
      [
        ownerUsername,
        JSON.stringify({
          likesPriceBdt: roundedLikes,
          guildPriceBdt: roundedGuild,
          likesEnabled,
          guildEnabled,
        }),
      ],
    );
  });

  return getEffectiveCommercialSettings();
}

export { mapDatabaseError };
