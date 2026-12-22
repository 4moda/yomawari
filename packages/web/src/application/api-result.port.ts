import type { ApiErrorCode, ApiErrorReason } from "@yomawari/shared/api-error";

/** A server answer: the body, or the error code (a failed request counts as `internal`). */
export type ApiResult<T> =
  | { readonly kind: "ok"; readonly value: T }
  | {
      readonly kind: "error";
      readonly code: ApiErrorCode;
      readonly reason?: ApiErrorReason;
      readonly retryAt?: string;
    };
