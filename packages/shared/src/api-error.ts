const API_ERROR_CODES = [
  "badRequest",
  "unauthorized",
  "forbidden",
  "notFound",
  "internal",
  "unavailable",
] as const;

/**
 * `badRequest` is answered with HTTP 400, `unauthorized` (login required) with 401,
 * `forbidden` (a request from another origin) with 403, `notFound` with 404, `internal` with 500,
 * and `unavailable` (a feature the server is not configured for, such as EVE SSO) with 503.
 */
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** The body of every API error. `message` is English, for developers; the UI shows its own text. */
export interface ApiErrorResponse {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly message: string;
    /** UTC ISO 8601: what is `unavailable` will not be tried again before this time. */
    readonly retryAt?: string;
  };
}

export function apiError(code: ApiErrorCode, message: string, retryAt?: string): ApiErrorResponse {
  return { error: { code, message, ...(retryAt === undefined ? {} : { retryAt }) } };
}

/** Checks a value (a controller result, or a body received over HTTP) for the error shape. */
export function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  if (typeof value !== "object" || value === null || !("error" in value)) return false;
  const { error } = value;
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    API_ERROR_CODES.some((code) => code === error.code) &&
    "message" in error &&
    typeof error.message === "string" &&
    (!("retryAt" in error) || typeof error.retryAt === "string")
  );
}
