import { createHash } from "node:crypto";
import type { SessionMetadata } from "@yomawari/shared/domain/identity/session.entity";

/** Include identity, grant and lifetime, not mutable token ciphertext/version. */
export function socketBinding(
  session: Pick<SessionMetadata, "characterId" | "createdAt" | "expiresAt" | "scopes">,
): string {
  const fields = [
    session.characterId,
    session.createdAt.getTime(),
    session.expiresAt.getTime(),
    [...new Set(session.scopes)].sort(),
  ];
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}
