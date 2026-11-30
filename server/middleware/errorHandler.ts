import type { NextFunction, Request, Response } from 'express';

export type SafeErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_ERROR'
  | 'NOT_CONFIGURED'
  | 'PROVIDER_AUTH_ERROR'
  | 'INSUFFICIENT_CREDITS'
  | 'UNSUPPORTED_MODEL'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'TIMEOUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'INVALID_RESPONSE'
  | 'ORDER_FLOW_NOT_CONFIGURED'
  | 'PAYMENT_GATEWAY_REQUIRED'
  | 'PERSISTENCE_REQUIRED'
  | 'PRICE_NOT_CONFIGURED'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'DIRECT_FIRESTORE_CHECKOUT'
  | 'DIRECT_FIRESTORE_TRACKING'
  | 'DATABASE_ERROR'
  | 'LIVE_DISPATCH_PAUSED'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: SafeErrorCode;

  constructor(statusCode: number, code: SafeErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function sendSafeError(
  res: Response,
  statusCode: number,
  code: SafeErrorCode,
  message: string,
): void {
  if (res.headersSent) {
    return;
  }
  res.status(statusCode).json({
    error: {
      code,
      message,
    },
  });
}

export function errorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    sendSafeError(res, err.statusCode, err.code, err.message);
    return;
  }

  if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
    sendSafeError(res, 413, 'BAD_REQUEST', 'Request payload is too large.');
    return;
  }

  if (err instanceof SyntaxError) {
    sendSafeError(res, 400, 'BAD_REQUEST', 'Malformed JSON request body.');
    return;
  }

  sendSafeError(
    res,
    500,
    'INTERNAL_ERROR',
    'An unexpected server error occurred. Please try again.',
  );
}
