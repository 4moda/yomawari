import { toSystemId, type SystemId } from "../../shared-kernel/system-id.value";

/** An unvalidated sovereignty: owner ids are `null` when the system has no such owner. */
export interface SovereigntyInput {
  readonly systemId: number;
  readonly allianceId: number | null;
  readonly corporationId: number | null;
  readonly factionId: number | null;
}

/**
 * Who holds a system (entity Sovereignty in docs/domain/contexts.md). Owner ids are positive
 * integers, or `null` when the system has no such owner.
 */
export interface Sovereignty {
  readonly systemId: SystemId;
  readonly allianceId: number | null;
  readonly corporationId: number | null;
  readonly factionId: number | null;
}

/** Throws a RangeError unless every owner id is `null` or a positive integer; returns a frozen copy. */
export function createSovereignty(input: SovereigntyInput): Sovereignty {
  return Object.freeze({
    systemId: toSystemId(input.systemId),
    allianceId: ownerId("alliance", input.allianceId),
    corporationId: ownerId("corporation", input.corporationId),
    factionId: ownerId("faction", input.factionId),
  });
}

function ownerId(name: string, value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`A ${name} id must be a positive integer or null, got ${String(value)}`);
  }
  return value;
}
