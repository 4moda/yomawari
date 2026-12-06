/** `badRequest` is answered with HTTP 400, `notFound` with HTTP 404. */
export type ApiErrorCode = "badRequest" | "notFound";

/** The body of every API error. `message` is English, for developers; the UI shows its own text. */
export interface ApiErrorResponse {
  readonly error: { readonly code: ApiErrorCode; readonly message: string };
}

export function apiError(code: ApiErrorCode, message: string): ApiErrorResponse {
  return { error: { code, message } };
}

/** Checks a value (a controller result, or a body received over HTTP) for the error shape. */
export function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  if (typeof value !== "object" || value === null || !("error" in value)) return false;
  const { error } = value;
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "badRequest" || error.code === "notFound") &&
    "message" in error &&
    typeof error.message === "string"
  );
}
