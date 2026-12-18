import { toCharacterId, type CharacterId } from "../shared-kernel/character-id.value";
import { toSystemId, type SystemId } from "../shared-kernel/system-id.value";

/** Unvalidated participant (victim or attacker) on a killmail. */
export interface KillmailParticipantInput {
  readonly characterId: number | null;
  readonly corporationId: number | null;
  readonly allianceId: number | null;
  readonly shipTypeId: number | null;
  readonly shipGroupId: number | null;
}

/** Victim or attacker on a killmail. NPC or absent attributes are `null`. */
export interface KillmailParticipant {
  readonly characterId: CharacterId | null;
  readonly corporationId: number | null;
  readonly allianceId: number | null;
  readonly shipTypeId: number | null;
  readonly shipGroupId: number | null;
}

/** Unvalidated input for creating a `Killmail` entity. */
export interface KillmailInput {
  readonly id: number;
  readonly sequence?: number;
  readonly occurredAt: Date;
  readonly systemId: number;
  readonly victim: KillmailParticipantInput;
  readonly attackers: readonly KillmailParticipantInput[];
  readonly totalValue: number;
}

/**
 * An observed ship destruction record (entity Killmail in docs/domain/contexts.md).
 * Immutable once created.
 */
export interface Killmail {
  readonly id: number;
  readonly sequence?: number;
  readonly occurredAt: Date;
  readonly systemId: SystemId;
  readonly victim: KillmailParticipant;
  readonly attackers: readonly KillmailParticipant[];
  readonly totalValue: number;
}

/** Capsules (group 29): the second Capsule type is a special edition. */
const CAPSULE_GROUP_ID = 29;
const CAPSULE_TYPE_IDS: readonly number[] = [670, 33328];

export const isCapsule = ({ shipTypeId, shipGroupId }: KillmailParticipant): boolean =>
  shipGroupId === CAPSULE_GROUP_ID ||
  (shipTypeId !== null && CAPSULE_TYPE_IDS.includes(shipTypeId));

/** Validates invariants and returns a deeply frozen `Killmail` copy (with cloned `occurredAt`). */
export function createKillmail(input: KillmailInput): Killmail {
  if (!Number.isSafeInteger(input.id) || input.id <= 0) {
    throw new RangeError(`A killmail id must be a positive integer, got ${String(input.id)}`);
  }
  if (
    input.sequence !== undefined &&
    (!Number.isSafeInteger(input.sequence) || input.sequence < 0)
  ) {
    throw new RangeError("A killmail sequence must be a non-negative integer");
  }
  if (!Number.isFinite(input.occurredAt.getTime())) {
    throw new RangeError("occurredAt must be a valid Date");
  }
  if (!Number.isFinite(input.totalValue) || input.totalValue < 0) {
    throw new RangeError(
      `totalValue must be a finite non-negative number, got ${String(input.totalValue)}`,
    );
  }
  return Object.freeze({
    id: input.id,
    ...(input.sequence === undefined ? {} : { sequence: input.sequence }),
    occurredAt: new Date(input.occurredAt.getTime()),
    systemId: toSystemId(input.systemId),
    victim: createParticipant(input.victim),
    attackers: Object.freeze(input.attackers.map(createParticipant)),
    totalValue: input.totalValue,
  });
}

function createParticipant(input: KillmailParticipantInput): KillmailParticipant {
  return Object.freeze({
    characterId: input.characterId === null ? null : toCharacterId(input.characterId),
    corporationId: optionalPositiveInt("corporation", input.corporationId),
    allianceId: optionalPositiveInt("alliance", input.allianceId),
    shipTypeId: optionalPositiveInt("ship type", input.shipTypeId),
    shipGroupId: optionalPositiveInt("ship group", input.shipGroupId),
  });
}

function optionalPositiveInt(name: string, value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`A ${name} id must be a positive integer or null, got ${String(value)}`);
  }
  return value;
}
