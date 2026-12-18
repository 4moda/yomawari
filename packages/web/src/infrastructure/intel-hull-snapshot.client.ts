import type { z } from "zod";
import {
  estimateIntelHull,
  INTEL_HULL_WINDOW_MS,
  type IntelHullTarget,
} from "../application/intel-hull-evidence.usecase";
import type { latestSchema } from "./latest-snapshot.client";

const MAX_COVERAGE_AGE_MS = 2 * 60_000;

/**
 * Only a search over an already-received snapshot. Feed capture metadata is not a guarantee of
 * every kill's availability, and the hourly archive can trim the earliest loaded publications.
 */
export function intelHullFromSnapshot(
  latest: z.output<typeof latestSchema>,
  target: IntelHullTarget,
  nowUtc: number,
) {
  const { coverage, killmails, names } = latest;
  if (
    !coverage.caughtUp ||
    coverage.gaps.length !== 0 ||
    coverage.updatedAt === undefined ||
    (coverage.blockedUntil != null && Date.parse(coverage.blockedUntil) > nowUtc)
  )
    return null;
  const coveredThrough = Math.min(Date.parse(coverage.updatedAt), Date.parse(latest.generatedAt));
  const windowStart = target.sightedAt - INTEL_HULL_WINDOW_MS;
  if (
    !Number.isFinite(nowUtc) ||
    coveredThrough > nowUtc ||
    nowUtc - coveredThrough > MAX_COVERAGE_AGE_MS ||
    target.sightedAt > coveredThrough ||
    Date.parse(coverage.since) > windowStart ||
    Date.parse(coverage.collectingSince) > windowStart ||
    !killmails.some((kill) => Date.parse(kill.occurredAt) <= windowStart)
  )
    return null;

  return estimateIntelHull(target, { publications: killmails, names, usable: true });
}
