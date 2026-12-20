import { jumpDistances } from "../domain/jump-distance.service";
import type { RosterLocalPosition } from "./read-local-move.usecase";
import type { RosterIntelReport, RosterIntelScan } from "./read-roster-intel.usecase";

const WARNING_MAX_AGE_MS = 60_000;

export interface RosterIntelWarning {
  readonly eventId: number;
  readonly systemId: number;
  readonly targets: readonly { readonly characterId: number; readonly localSystemId: number }[];
}

/** One warning per new stream event; Local position proofs and receipt attribution stay separate. */
export function advanceRosterIntelWarnings(
  previous: readonly RosterIntelWarning[],
  scan: RosterIntelScan,
  before: readonly RosterLocalPosition[],
  current: readonly RosterLocalPosition[],
  stargates: readonly { readonly from: number; readonly to: number }[],
  {
    since,
    now,
    maxJumps,
  }: { readonly since: number; readonly now: number; readonly maxJumps: number },
): readonly RosterIntelWarning[] {
  const byId = new Map(scan.reports.map((report) => [report.id, report]));
  const lastClear = new Map<number, number>();
  for (const report of scan.reports) {
    const at = Date.parse(report.observedAt);
    const previousClear = lastClear.get(report.systemId);
    if (
      report.status === "clear" &&
      at <= now &&
      (previousClear === undefined || at > previousClear)
    )
      lastClear.set(report.systemId, at);
  }
  const live = (report: RosterIntelReport): boolean => {
    const at = Date.parse(report.observedAt);
    const clearedAt = lastClear.get(report.systemId);
    return (
      report.status === "sighting" &&
      at > since &&
      at <= now &&
      now - at < WARNING_MAX_AGE_MS &&
      (clearedAt === undefined || at > clearedAt)
    );
  };
  const proof = new Map(
    current
      .filter(({ expiresAt }) => expiresAt > now)
      .map((position) => [position.characterId, position]),
  );
  const continuous = before.filter(
    ({ characterId, systemId, expiresAt }) =>
      expiresAt > now && proof.get(characterId)?.systemId === systemId,
  );
  const validTargets = new Map(
    continuous.map(({ characterId, systemId }) => [characterId, systemId]),
  );
  const gateDistances = new Map<number, ReadonlyMap<number, number>>();
  const nearby = (origin: number, destination: number): boolean => {
    let distances = gateDistances.get(origin);
    if (distances === undefined) {
      distances = jumpDistances(stargates, origin);
      gateDistances.set(origin, distances);
    }
    const distance = distances.get(destination);
    return distance !== undefined && distance <= maxJumps;
  };
  const lateObservers = new Map<number, number[]>();
  for (const { eventId, observerId } of scan.lateObserverAppends) {
    const observers = lateObservers.get(eventId);
    if (observers === undefined) lateObservers.set(eventId, [observerId]);
    else observers.push(observerId);
  }
  const existing = previous.flatMap((warning) => {
    const report = byId.get(warning.eventId);
    if (report === undefined || !live(report)) return [];
    const targets = warning.targets.filter(
      ({ characterId, localSystemId }) => validTargets.get(characterId) === localSystemId,
    );
    if (targets.length === 0) return [];
    // Only live new copies can add their own listener to an existing warning.
    // A position change or baseline read never creates a new warning for old Intel.
    for (const characterId of lateObservers.get(warning.eventId) ?? []) {
      if (targets.some((target) => target.characterId === characterId)) continue;
      const localSystemId = validTargets.get(characterId);
      if (localSystemId !== undefined && nearby(localSystemId, report.systemId))
        targets.push({ characterId, localSystemId });
    }
    return [{ ...warning, targets }];
  });
  const appended = new Set(scan.newlyAppendedIds);
  if (appended.size === 0 || continuous.length === 0) return existing;
  const immediatelyPrior = new Set(previous.map(({ eventId }) => eventId));
  const newWarnings = scan.reports.flatMap((report) => {
    if (!appended.has(report.id) || immediatelyPrior.has(report.id) || !live(report)) return [];
    const targets = continuous.flatMap(({ characterId, systemId }) =>
      nearby(systemId, report.systemId) ? [{ characterId, localSystemId: systemId }] : [],
    );
    return targets.length ? [{ eventId: report.id, systemId: report.systemId, targets }] : [];
  });
  return [...newWarnings, ...existing];
}
