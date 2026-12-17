import { injectable } from "../../di/injectable";
import type { RefreshTokenProtector } from "../../application/identity/refresh-token-protector.port";

/**
 * Explicit unencrypted pass-through for local SQLite storage only (ADR 0009, ADR 0024,
 * docs/cloud/architecture.md).
 *
 * Local desktop files intentionally store refresh tokens unencrypted on the user's machine and
 * keep existing on-disk `shape = 1` session rows readable without migration. Cloud deployments
 * must NOT use this class; cloud composition must bind a real KMS-backed protector instead.
 */
@injectable()
export class UnencryptedLocalRefreshTokenProtector implements RefreshTokenProtector {
  protect(plaintext: string): Promise<string> {
    if (plaintext === "") {
      return Promise.reject(new RangeError("Refresh token must not be empty"));
    }
    return Promise.resolve(plaintext);
  }

  unprotect(stored: string): Promise<string> {
    if (stored === "") {
      return Promise.reject(new RangeError("Stored refresh token must not be empty"));
    }
    return Promise.resolve(stored);
  }
}
