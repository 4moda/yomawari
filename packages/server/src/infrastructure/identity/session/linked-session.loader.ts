import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { z } from "zod";
import type { LinkedSession } from "../../../application/identity/linked-session-repository.port";

const schema = z.array(
  z.object({
    sessionId: z.string().transform(toSessionId),
    characterId: z.number().transform(toCharacterId),
    characterName: z.string(),
  }),
);

/** Reads the stored JSON of the characters added to a session, the same in every store. */
export function loadLinkedSessions(body: string): readonly LinkedSession[] {
  return schema.parse(JSON.parse(body));
}
