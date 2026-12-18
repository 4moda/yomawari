import {
  isCapsule,
  type KillmailParticipantInput,
} from "@yomawari/shared/domain/activity/killmail.entity";
import type { ReportShip } from "../domain/report.value";
import { newerPublishedKill, type PublishedKill } from "./system-kill-assembly.usecase";

export const INTEL_HULL_WINDOW_MS = 60 * 60_000;
const BUCKET_MS = 5 * 60_000;
const MIN_SAMPLES = 5;
const MIN_PERCENT = 80;

type AttackContext = "single-attacker" | "multi-attacker";
type Context = AttackContext | "loss";

/** Observed same-system sample support, not a probability about what the pilot flies now. */
export interface IntelHullEvidence {
  readonly shipTypeId: number;
  readonly shipName: string;
  readonly context: AttackContext;
  readonly matchingSamples: number;
  readonly samples: number;
  readonly percent: number;
  readonly windowMinutes: number;
}

export interface IntelHullTarget {
  readonly systemId: number;
  readonly characterId: number | null;
  /** UTC milliseconds of the report that named this pilot, not a later nameless update. */
  readonly sightedAt: number;
  readonly reportedHull: ReportShip;
}

export type IntelHullEstimator = (sighting: IntelHullTarget) => IntelHullEvidence | null;

interface Source {
  /** Decoded raw publications from latest and the exact system's history: no grouping/capping. */
  readonly publications: readonly PublishedKill[];
  readonly names: Readonly<Record<string, string>>;
  /** Established by the caller; don't use failed, stale or known-gapped data. */
  readonly usable: boolean;
}

function validId(id: number | null): id is number {
  return id !== null && Number.isSafeInteger(id) && id > 0;
}

function knownHull(participant: KillmailParticipantInput) {
  const { shipTypeId } = participant;
  return validId(shipTypeId) && !isCapsule({ ...participant, characterId: null })
    ? shipTypeId
    : null;
}

function observation(kill: PublishedKill, characterId: number) {
  const ownAttacks = kill.attackers.filter((row) => row.characterId === characterId);
  if (kill.victim.characterId === characterId) {
    if (ownAttacks.length !== 0) return null;
    return { context: "loss", hull: knownHull(kill.victim) } as const;
  }
  const [own] = ownAttacks;
  if (own === undefined || ownAttacks.length !== 1) return null;
  const hull = knownHull(own);
  if (kill.attackers.length === 1) return { context: "single-attacker", hull } as const;
  const identified = new Set(kill.attackers.map((row) => row.characterId).filter(validId));
  // There are at least two identified players; that tells us nothing of their fleet membership.
  if (identified.size >= 2) return { context: "multi-attacker", hull } as const;
  // A sole identified player among unresolved attackers is not a verified solo kill.
  return null;
}

function tally(buckets: ReadonlyMap<number, ReadonlySet<number>>) {
  const counts = new Map<number, number>();
  let samples = 0;
  for (const hulls of buckets.values()) {
    const [hull] = hulls;
    // Several distinct known hulls in one short interval aren't independent or decisive evidence.
    if (hull === undefined || hulls.size !== 1) continue;
    counts.set(hull, (counts.get(hull) ?? 0) + 1);
    samples += 1;
  }
  return { counts, samples };
}

/** A cautious, read-only projection over already-loaded facts. No requests or history state. */
export function estimateIntelHull(
  sighting: IntelHullTarget,
  source: Source,
): IntelHullEvidence | null {
  const { characterId, systemId, sightedAt, reportedHull } = sighting;
  if (
    !source.usable ||
    !validId(characterId) ||
    !validId(systemId) ||
    !Number.isFinite(sightedAt) ||
    reportedHull.shipTypeId !== null ||
    reportedHull.shipGroupId !== null ||
    reportedHull.shipName !== null
  )
    return null;

  // Overlapping latest/history or recovered frames must not vote more than once.
  const byKill = new Map<number, PublishedKill>();
  for (const entry of source.publications) {
    const previous = byKill.get(entry.id);
    if (previous === undefined || newerPublishedKill(entry, previous)) byKill.set(entry.id, entry);
  }

  const buckets = new Map<Context, Map<number, Set<number>>>();
  for (const kill of byKill.values()) {
    const occurredAt = Date.parse(kill.occurredAt);
    const before = sightedAt - occurredAt;
    if (kill.systemId !== systemId || !(before > 0 && before <= INTEL_HULL_WINDOW_MS)) continue;
    const seen = observation(kill, characterId);
    if (seen === null || seen.hull === null) continue;
    const slot = Math.floor(occurredAt / BUCKET_MS);
    const context = buckets.get(seen.context) ?? new Map<number, Set<number>>();
    const hulls = context.get(slot) ?? new Set<number>();
    hulls.add(seen.hull);
    context.set(slot, hulls);
    buckets.set(seen.context, context);
  }

  let strongest: IntelHullEvidence | null = null;
  for (const [context, own] of buckets) {
    // A loss is factual evidence of a ship at that time, not a vote for an attack context.
    if (context === "loss") continue;
    const { counts, samples } = tally(own);
    if (samples < MIN_SAMPLES) continue;
    for (const [shipTypeId, matchingSamples] of counts) {
      if (matchingSamples * 100 < MIN_PERCENT * samples) continue;
      const shipName = source.names[String(shipTypeId)]?.trim();
      if (!shipName) continue;
      if (
        [...buckets].some(
          ([other, slots]) =>
            other !== context &&
            [...slots.values()].some((hulls) => [...hulls].some((hull) => hull !== shipTypeId)),
        )
      )
        continue;
      // A threshold above half ensures a unique mode within this context. If multiple contexts
      // agree, describe the best supported one; never add their denominators.
      if (strongest === null || matchingSamples > strongest.matchingSamples) {
        strongest = {
          shipName,
          shipTypeId,
          context,
          matchingSamples,
          samples,
          percent: Math.round((matchingSamples * 100) / samples),
          windowMinutes: INTEL_HULL_WINDOW_MS / 60_000,
        };
      }
    }
  }
  return strongest;
}
