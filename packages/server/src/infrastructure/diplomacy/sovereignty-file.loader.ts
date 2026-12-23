import { SOVEREIGNTY_FORMAT_VERSION } from "@yomawari/shared/diplomacy";
import {
  createSovereignty,
  type Sovereignty,
} from "@yomawari/shared/domain/diplomacy/sovereignty.entity";
import { z } from "zod";

const ownerId = z.number().nullable();
// The web has the same schema in diplomacy-api.client.ts; keep the two in step.
const sovereigntyFileSchema = z.object({
  formatVersion: z.literal(SOVEREIGNTY_FORMAT_VERSION),
  sovereignties: z
    .array(
      z.object({
        systemId: z.number(),
        allianceId: ownerId,
        corporationId: ownerId,
        factionId: ownerId,
      }),
    )
    // Somebody always holds a system, and the Ansiblex check needs one holder per system.
    .min(1)
    .refine((list) => new Set(list.map(({ systemId }) => systemId)).size === list.length),
});

/** Throws for another shape or format version, no system, or a system given twice. */
export function parseSovereigntyFile(json: unknown): readonly Sovereignty[] {
  return sovereigntyFileSchema.parse(json).sovereignties.map(createSovereignty);
}
