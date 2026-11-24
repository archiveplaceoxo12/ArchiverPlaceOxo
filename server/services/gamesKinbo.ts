import { AppError } from '../middleware/errorHandler.ts';

export const SUPPORTED_FF_REGIONS = [
  'BD',
  'IND',
  'BR',
  'US',
  'SAC',
  'NA',
  'TH',
  'ID',
  'SG',
  'PK',
] as const;

const REGION_SET = new Set<string>(SUPPORTED_FF_REGIONS);

export type FreeFireRegion = (typeof SUPPORTED_FF_REGIONS)[number];

const GAMESKINBO_ENV_ALIASES = ['GAMESKINBO_API_KEY', 'GAMES_KINBO_API_KEY', 'GAMESKINBO_KEY'] as const;

function resolveGamesKinboApiKey(): string | undefined {
  for (const name of GAMESKINBO_ENV_ALIASES) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

export function isGamesKinboConfigured(): boolean {
  return Boolean(resolveGamesKinboApiKey());
}

export function validatePlayerQuery(uidRaw: unknown, regionRaw: unknown): {
  uid: string;
  region: FreeFireRegion;
} {
  const uid = typeof uidRaw === 'string' ? uidRaw.trim() : '';
  const region =
    typeof regionRaw === 'string' && regionRaw.trim().length > 0
      ? regionRaw.trim().toUpperCase()
      : 'BD';

  if (!/^\d{5,20}$/.test(uid)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Enter a valid numeric Free Fire UID (5 to 20 digits).',
    );
  }

  if (!REGION_SET.has(region)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Unsupported region. Choose one of: ${SUPPORTED_FF_REGIONS.join(', ')}.`,
    );
  }

  return { uid, region: region as FreeFireRegion };
}

export async function lookupFreeFirePlayer(uid: string, region: FreeFireRegion): Promise<unknown> {
  const apiKey = resolveGamesKinboApiKey();
  if (!apiKey) {
    throw new AppError(
      503,
      'NOT_CONFIGURED',
      'Games Kinbo is not configured on the server. Add GAMESKINBO_API_KEY in Settings → Secrets.',
    );
  }

  const url = new URL('https://api.gameskinbo.com/ff-info/get');
  url.searchParams.set('uid', uid);
  url.searchParams.set('region', region);

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        'x-api-key': apiKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new AppError(504, 'TIMEOUT', 'Games Kinbo lookup timed out. Please try again.');
    }
    throw new AppError(502, 'PROVIDER_UNAVAILABLE', 'Could not connect to Games Kinbo right now.');
  }

  if (response.status === 401 || response.status === 403) {
    throw new AppError(
      502,
      'PROVIDER_AUTH_ERROR',
      'The server Games Kinbo API key was rejected.',
    );
  }

  if (response.status === 402) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'The UID was invalid, not found in this region, or the lookup could not be completed.',
    );
  }

  if (response.status === 404) {
    throw new AppError(404, 'NOT_FOUND', 'No player data was found for that UID and region.');
  }

  if (response.status === 429) {
    throw new AppError(
      429,
      'RATE_LIMITED',
      'Games Kinbo rate limit or monthly quota reached. Please wait and try again later.',
    );
  }

  if (!response.ok) {
    throw new AppError(
      502,
      'PROVIDER_UNAVAILABLE',
      'Games Kinbo service is temporarily unavailable.',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new AppError(
      502,
      'INVALID_RESPONSE',
      'Games Kinbo returned a non-JSON response.',
    );
  }

  try {
    return await response.json();
  } catch {
    throw new AppError(
      502,
      'INVALID_RESPONSE',
      'Games Kinbo returned malformed JSON data.',
    );
  }
}
