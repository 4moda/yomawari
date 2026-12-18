import { createHash, randomBytes } from "node:crypto";
import { injectable } from "../../di/injectable";
import type { SessionSecrets } from "../../application/identity/session-secrets.port";
import { toSessionId, type SessionId } from "@yomawari/shared/domain/identity/session.entity";

/** Session secrets with node:crypto: 32 random bytes (base64url), keyed by their SHA-256 (hex). */
@injectable()
export class NodeSessionSecrets implements SessionSecrets {
  newSecret(): string {
    return randomBytes(32).toString("base64url");
  }

  idOf(secret: string): SessionId {
    return toSessionId(createHash("sha256").update(secret).digest("hex"));
  }
}
