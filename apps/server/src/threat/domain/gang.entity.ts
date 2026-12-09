import { toCharacterId, type CharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId, type SystemId } from "../../shared-kernel/system-id.value";
import { DEFAULT_GANG_POLICY, type GangPolicy } from "./gang-policy.value";

/** Origin of a gang sighting. */
export const SIGHTING_SOURCES = ["killmail", "intel", "local"] as const;
export type SightingSource = (typeof SIGHTING_SOURCES)[number];

/** High-threat tactical capabilities carried by a gang (docs/domain/contexts.md). */
export const GANG_CAPABILITIES = [
  "interdictor",
  "heavyInterdictor",
  "blackOps",
  "cyno",
  "capital",
] as const;
export type Capability = (typeof GANG_CAPABILITIES)[number];

/** Stable identifier of a tracked gang. */
export type GangId = string & { readonly __brand: "GangId" };

/** Throws a RangeError for an empty gang id. */
export function toGangId(value: string): GangId {
  const trimmed = value.trim();
  if (trimmed === "") {
    throw new RangeError("A gang id must not be empty");
  }
  return trimmed as GangId;
}

/** Unvalidated sighting record. */
export interface SightingInput {
  readonly systemId: number;
  readonly observedAt: Date;
  readonly source: SightingSource;
}

/** One confirmed sighting of a gang (value Sighting in docs/domain/contexts.md). */
export interface Sighting {
  readonly systemId: SystemId;
  readonly observedAt: Date;
  readonly source: SightingSource;
}

/** Validates invariants and returns a frozen `Sighting` with a cloned `observedAt` Date. */
export function createSighting(input: SightingInput): Sighting {
  if (!Number.isFinite(input.observedAt.getTime())) {
    throw new RangeError("Sighting observedAt must be a valid Date");
  }
  return Object.freeze({
    systemId: toSystemId(input.systemId),
    observedAt: new Date(input.observedAt.getTime()),
    source: input.source,
  });
}

/** Unvalidated input for creating a `Gang` aggregate. */
export interface GangInput {
  readonly id: string;
  readonly members: readonly number[];
  readonly sightings: readonly SightingInput[];
  readonly capabilities: readonly Capability[];
}

/**
 * A group of pilots operating together (aggregate Gang in docs/domain/contexts.md).
 * Immutable once created; always holds at least `policy.minMembers` unique members and at least
 * one sighting.
 */
export interface Gang {
  readonly id: GangId;
  readonly members: readonly CharacterId[];
  readonly sightings: readonly Sighting[];
  readonly capabilities: readonly Capability[];
  readonly lastSeen: Sighting;
}

/** Validates invariants and returns a deeply frozen `Gang` aggregate. */
export function createGang(input: GangInput, policy: GangPolicy = DEFAULT_GANG_POLICY): Gang {
  const id = toGangId(input.id);

  const memberSet = new Set<CharacterId>();
  for (const rawId of input.members) {
    memberSet.add(toCharacterId(rawId));
  }
  const members = [...memberSet].sort((a, b) => a - b);
  if (members.length < policy.minMembers) {
    throw new RangeError(
      `A gang requires at least ${String(policy.minMembers)} unique members, got ${String(members.length)}`,
    );
  }

  if (input.sightings.length === 0) {
    throw new RangeError("A gang must have at least one sighting");
  }
  const sightings = input.sightings.map(createSighting).sort(compareSightings);
  const lastSeen = sightings[sightings.length - 1] as Sighting;

  const capabilitySet = new Set<Capability>(input.capabilities);
  const capabilities = GANG_CAPABILITIES.filter((cap) => capabilitySet.has(cap));

  return Object.freeze({
    id,
    members: Object.freeze(members),
    sightings: Object.freeze(sightings),
    capabilities: Object.freeze(capabilities),
    lastSeen,
  });
}

/** True when `gang.lastSeen` is at or past `policy.memoryWindowMs` before `now`. */
export function isGangExpired(
  gang: Gang,
  now: Date,
  policy: GangPolicy = DEFAULT_GANG_POLICY,
): boolean {
  if (!Number.isFinite(now.getTime())) {
    throw new RangeError("now must be a valid Date");
  }
  return now.getTime() - gang.lastSeen.observedAt.getTime() >= policy.memoryWindowMs;
}

/**
 * Linear confidence decay from `1` (just seen) to `0` (at or beyond `policy.memoryWindowMs`).
 */
export function gangConfidence(
  lastSeenAt: Date,
  now: Date,
  policy: GangPolicy = DEFAULT_GANG_POLICY,
): number {
  if (!Number.isFinite(lastSeenAt.getTime()) || !Number.isFinite(now.getTime())) {
    throw new RangeError("lastSeenAt and now must be valid Dates");
  }
  const elapsedMs = now.getTime() - lastSeenAt.getTime();
  if (elapsedMs <= 0) return 1;
  if (elapsedMs >= policy.memoryWindowMs) return 0;
  return 1 - elapsedMs / policy.memoryWindowMs;
}

function compareSightings(a: Sighting, b: Sighting): number {
  const timeDiff = a.observedAt.getTime() - b.observedAt.getTime();
  if (timeDiff !== 0) return timeDiff;
  const sysDiff = a.systemId - b.systemId;
  if (sysDiff !== 0) return sysDiff;
  if (a.source < b.source) return -1;
  if (a.source > b.source) return 1;
  return 0;
}
