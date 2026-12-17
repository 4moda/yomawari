import { createToken } from "../../di/token";

/**
 * Persistence-boundary port for protecting session refresh tokens at rest (ADR 0024).
 *
 * Asynchronous so a cloud storage adapter can delegate to AWS KMS without changing callers or
 * compare-and-swap logic. Callers must never pass `null` (absent tokens skip this port).
 * Implementations must fail closed (never silently fall back to plaintext on error) and must
 * never include token contents in thrown errors.
 */
export interface RefreshTokenProtector {
  /** Converts a non-empty plaintext refresh token into its stored representation. */
  protect(plaintext: string): Promise<string>;
  /** Restores a non-empty plaintext refresh token from its stored representation. */
  unprotect(stored: string): Promise<string>;
}

export const REFRESH_TOKEN_PROTECTOR_TOKEN = createToken<RefreshTokenProtector>(
  "identity.RefreshTokenProtector",
);
