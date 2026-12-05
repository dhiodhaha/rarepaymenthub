import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class RareApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RareApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorPayload(err: RareApiError) {
  return {
    error: {
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    },
  };
}
