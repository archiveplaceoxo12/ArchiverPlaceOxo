import { AppError } from '../middleware/errorHandler.ts';

export const WALLET_METHODS = ['BKASH', 'NAGAD', 'UPAY'] as const;
export type WalletMethod = (typeof WALLET_METHODS)[number];

export type ServiceType = 'INSTANT_LIKES' | 'GUILD_GLORY';

const BD_WALLET_NUMBER_RE = /^01[3-9]\d{8}$/;

export const NEUTRAL_TRANSFER_INSTRUCTION = 'Use the transfer method supported by this receiver account';

export interface PublicWalletMethod {
  id: WalletMethod;
  name: string;
  number: string;
  enabled: boolean;
  transferType: string;
}

export interface PublicPaymentConfig {
  currency: 'BDT';
  configured: boolean;
  allThreeConfigured: boolean;
  databaseConfigured: boolean;
  wallets: PublicWalletMethod[];
  unavailableMethods: Array<{ id: WalletMethod; name: string }>;
  disclaimer: string;
}

function resolveWalletNumberFromEnv(envName: string): string {
  return process.env[envName]?.trim() ?? '';
}

export function isValidWalletNumber(num: string): boolean {
  return BD_WALLET_NUMBER_RE.test(num.trim());
}

export function getPublicPaymentConfig(): PublicPaymentConfig {
  const candidates: Array<{ id: WalletMethod; name: string; envName: string }> = [
    { id: 'BKASH', name: 'bKash', envName: 'PAYMENT_BKASH_NUMBER' },
    { id: 'NAGAD', name: 'Nagad', envName: 'PAYMENT_NAGAD_NUMBER' },
    { id: 'UPAY', name: 'Upay', envName: 'PAYMENT_UPAY_NUMBER' },
  ];

  const wallets: PublicWalletMethod[] = [];
  const unavailableMethods: Array<{ id: WalletMethod; name: string }> = [];

  for (const item of candidates) {
    const raw = resolveWalletNumberFromEnv(item.envName);
    if (isValidWalletNumber(raw)) {
      wallets.push({
        id: item.id,
        name: item.name,
        number: raw.trim(),
        enabled: true,
        transferType: NEUTRAL_TRANSFER_INSTRUCTION,
      });
    } else {
      unavailableMethods.push({ id: item.id, name: item.name });
    }
  }

  return {
    currency: 'BDT',
    configured: wallets.length > 0,
    allThreeConfigured: wallets.length === 3,
    databaseConfigured: true,
    wallets,
    unavailableMethods,
    disclaimer:
      'Transfer using your wallet app to the configured receiver number (use the transfer method supported by this receiver account), then submit your sender number and TrxID. Orders are fulfilled only after owner verification.',
  };
}

export function requireConfiguredWalletNumber(wallet: WalletMethod): string {
  const cfg = getPublicPaymentConfig();
  const match = cfg.wallets.find((w) => w.id === wallet && w.enabled);
  if (!match) {
    throw new AppError(
      503,
      'NOT_CONFIGURED',
      `Receiving wallet number for ${wallet} is not configured in server secrets yet.`,
    );
  }
  return match.number;
}

function readEnvPositivePrice(name: string, fallback: number): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100) / 100;
}

function readEnvFlag(name: string, fallback = true): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return fallback;
}

export interface EffectiveCommercialSettings {
  likesPriceBdt: number | null;
  guildPriceBdt: number | null;
  likesEnabled: boolean;
  guildEnabled: boolean;
  inrToBdtRate: number;
}

export async function getEffectiveCommercialSettings(): Promise<EffectiveCommercialSettings> {
  const likesPriceBdt = readEnvPositivePrice('FF_GLORY_LIKES_PRICE_BDT', 130);
  const guildPriceBdt = readEnvPositivePrice('FF_GLORY_GUILD_PRICE_BDT', 160);
  const likesEnabled = readEnvFlag('FF_GLORY_LIKES_ENABLED', true);
  const guildEnabled = readEnvFlag('FF_GLORY_GUILD_ENABLED', true);
  const rawRate = Number(process.env.FF_GLORY_INR_TO_BDT_RATE?.trim() || '1.35');
  const inrToBdtRate =
    Number.isFinite(rawRate) && rawRate > 0 ? Math.round(rawRate * 100) / 100 : 1.35;

  return {
    likesPriceBdt,
    guildPriceBdt,
    likesEnabled,
    guildEnabled,
    inrToBdtRate,
  };
}

export async function requireRetailPriceBdt(service: ServiceType): Promise<number> {
  const settings = await getEffectiveCommercialSettings();
  if (service === 'INSTANT_LIKES') {
    if (!settings.likesEnabled) {
      throw new AppError(
        503,
        'PROVIDER_UNAVAILABLE',
        'Free Fire Instant Likes is currently disabled by the site owner.',
      );
    }
    if (!settings.likesPriceBdt || settings.likesPriceBdt <= 0) {
      throw new AppError(
        503,
        'PRICE_NOT_CONFIGURED',
        'Price configuration missing for Instant Likes (FF_GLORY_LIKES_PRICE_BDT).',
      );
    }
    return settings.likesPriceBdt;
  }

  if (!settings.guildEnabled) {
    throw new AppError(
      503,
      'PROVIDER_UNAVAILABLE',
      'Free Fire Guild Glory Bot is currently disabled by the site owner.',
    );
  }
  if (!settings.guildPriceBdt || settings.guildPriceBdt <= 0) {
    throw new AppError(
      503,
      'PRICE_NOT_CONFIGURED',
      'Price configuration missing for Guild Glory Bot (FF_GLORY_GUILD_PRICE_BDT).',
    );
  }
  return settings.guildPriceBdt;
}
