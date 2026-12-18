import { z } from "zod";
import {
  createKillmail,
  type Killmail,
  type KillmailParticipantInput,
} from "@yomawari/shared/domain/activity/killmail.entity";

// What the zKillboard readers share: the shape of a killmail and its translation to the domain.

export const ZKILLBOARD_USER_AGENT = "yomawari";

const optionalPositiveIdSchema = z
  .number()
  .int()
  .nonnegative()
  .nullable()
  .optional()
  .transform((value) => (value !== null && value !== undefined && value > 0 ? value : null));

const zkbParticipantSchema = z.object({
  character_id: optionalPositiveIdSchema,
  corporation_id: optionalPositiveIdSchema,
  alliance_id: optionalPositiveIdSchema,
  ship_type_id: optionalPositiveIdSchema,
  final_blow: z.boolean().optional(),
});

const zkbMetaSchema = z.object({
  /** 0 where there is no celestial nearby (abyssal space). */
  locationID: z.number().int().nonnegative().optional(),
  hash: z.string().optional(),
  totalValue: z.number().nonnegative().optional(),
  npc: z.boolean().optional(),
  solo: z.boolean().optional(),
  awox: z.boolean().optional(),
});

/** A killmail as zKillboard gives it: ESI's fields (any may be missing) and `zkb` metadata. */
export const zkbKillEntrySchema = z.object({
  killmail_id: z.number().int().positive(),
  solar_system_id: z.number().int().positive().optional(),
  killmail_time: z.iso.datetime().optional(),
  victim: zkbParticipantSchema.optional(),
  attackers: z.array(zkbParticipantSchema).optional(),
  zkb: zkbMetaSchema.optional(),
});

type ZkbKillEntry = z.infer<typeof zkbKillEntrySchema>;

const EMPTY_PARTICIPANT: KillmailParticipantInput = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

/** zKillboard returned a non-2xx status. */
export class ZkillboardError extends Error {
  override readonly name = "ZkillboardError";

  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/**
 * Translates one entry; `fetchedAt` stands in for a missing `killmail_time`. The attacker who dealt
 * the final blow comes first.
 */
export function toKillmail(
  entry: ZkbKillEntry,
  systemId: number,
  fetchedAt: Date,
  sequence?: number,
): Killmail {
  return createKillmail({
    id: entry.killmail_id,
    ...(sequence === undefined ? {} : { sequence }),
    occurredAt: entry.killmail_time !== undefined ? new Date(entry.killmail_time) : fetchedAt,
    systemId,
    victim: entry.victim !== undefined ? toParticipant(entry.victim) : EMPTY_PARTICIPANT,
    attackers: [...(entry.attackers ?? [])]
      .sort((a, b) => Number(b.final_blow ?? false) - Number(a.final_blow ?? false))
      .map(toParticipant),
    totalValue: entry.zkb?.totalValue ?? 0,
  });
}

function toParticipant(raw: z.infer<typeof zkbParticipantSchema>): KillmailParticipantInput {
  return {
    characterId: raw.character_id,
    corporationId: raw.corporation_id,
    allianceId: raw.alliance_id,
    shipTypeId: raw.ship_type_id,
    shipGroupId: null,
  };
}
