import { toCharacterId, type CharacterId } from "../../shared-kernel/character-id.value";

/** Inclusive range of EVE NPC corporation IDs. */
export const NPC_CORP_ID_MIN = 1_000_000;
export const NPC_CORP_ID_MAX = 1_999_999;

export const SECURITY_STATUS_MIN = -10;
export const SECURITY_STATUS_MAX = 10;

/** Unvalidated input for creating a `PilotProfile` entity. */
export interface PilotProfileInput {
  readonly characterId: number;
  readonly name: string;
  readonly corporationId: number;
  readonly allianceId: number | null;
  readonly birthday: Date;
  readonly securityStatus: number;
}

/**
 * Public profile of a pilot (entity PilotProfile in docs/domain/contexts.md).
 * Immutable once created.
 */
export interface PilotProfile {
  readonly characterId: CharacterId;
  readonly name: string;
  readonly corporationId: number;
  readonly allianceId: number | null;
  readonly birthday: Date;
  readonly securityStatus: number;
  readonly isNpcCorp: boolean;
}

/** True when `corporationId` falls in EVE's NPC corporation ID range (`1000000..1999999`). */
export function isNpcCorporationId(corporationId: number): boolean {
  return (
    Number.isSafeInteger(corporationId) &&
    corporationId >= NPC_CORP_ID_MIN &&
    corporationId <= NPC_CORP_ID_MAX
  );
}

/** Validates invariants and returns a frozen `PilotProfile` copy (with cloned `birthday`). */
export function createPilotProfile(input: PilotProfileInput): PilotProfile {
  const name = input.name.trim();
  if (name === "") {
    throw new RangeError("Pilot name must not be empty");
  }
  if (!Number.isSafeInteger(input.corporationId) || input.corporationId <= 0) {
    throw new RangeError(
      `A corporation id must be a positive integer, got ${String(input.corporationId)}`,
    );
  }
  if (
    input.allianceId !== null &&
    (!Number.isSafeInteger(input.allianceId) || input.allianceId <= 0)
  ) {
    throw new RangeError(
      `An alliance id must be a positive integer or null, got ${String(input.allianceId)}`,
    );
  }
  if (!Number.isFinite(input.birthday.getTime())) {
    throw new RangeError("birthday must be a valid Date");
  }
  if (
    !Number.isFinite(input.securityStatus) ||
    input.securityStatus < SECURITY_STATUS_MIN ||
    input.securityStatus > SECURITY_STATUS_MAX
  ) {
    throw new RangeError(
      `securityStatus must be between -10 and 10, got ${String(input.securityStatus)}`,
    );
  }

  return Object.freeze({
    characterId: toCharacterId(input.characterId),
    name,
    corporationId: input.corporationId,
    allianceId: input.allianceId,
    birthday: new Date(input.birthday.getTime()),
    securityStatus: input.securityStatus,
    isNpcCorp: isNpcCorporationId(input.corporationId),
  });
}
