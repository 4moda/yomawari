import { toSystemId, type SystemId } from "../../shared-kernel/system-id.value";

/** Unvalidated 1-hour activity statistics for one solar system. */
export interface SystemActivityInput {
  readonly systemId: number;
  readonly shipJumps: number;
  readonly shipKills: number;
  readonly podKills: number;
  readonly npcKills: number;
  readonly observedAt: Date;
}

/**
 * 1-hour jump and kill counts for a solar system (value SystemActivity in docs/domain/contexts.md).
 * Every count is a non-negative integer; immutable once created.
 */
export interface SystemActivity {
  readonly systemId: SystemId;
  readonly shipJumps: number;
  readonly shipKills: number;
  readonly podKills: number;
  readonly npcKills: number;
  readonly observedAt: Date;
}

/** Validates non-negative integer counts and returns a frozen `SystemActivity` copy. */
export function createSystemActivity(input: SystemActivityInput): SystemActivity {
  if (!Number.isFinite(input.observedAt.getTime())) {
    throw new RangeError("observedAt must be a valid Date");
  }
  return Object.freeze({
    systemId: toSystemId(input.systemId),
    shipJumps: nonNegativeInt("shipJumps", input.shipJumps),
    shipKills: nonNegativeInt("shipKills", input.shipKills),
    podKills: nonNegativeInt("podKills", input.podKills),
    npcKills: nonNegativeInt("npcKills", input.npcKills),
    observedAt: new Date(input.observedAt.getTime()),
  });
}

function nonNegativeInt(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer, got ${String(value)}`);
  }
  return value;
}
