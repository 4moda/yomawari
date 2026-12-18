import { jumpDistances } from "../domain/jump-distance.service";
import type { RosterLocalPosition } from "./read-local-move.usecase";
import type { RosterIntelReport } from "./read-roster-intel.usecase";

const WARNING_MAX_AGE_MS = 60_000;

export interface RosterIntelWarning {
  readonly eventId: number;
  readonly systemId: number;
  readonly targets: readonly { readonly characterId: number; readonly localSystemId: number }[];
}

/** One warning per new stream event; Local position proofs and receipt attribution stay separate. */
export function advanceRosterIntelWarnings(
  previous: readonly RosterIntelWarning[],
  scan: {
    readonly reports: readonly RosterIntelReport[];
    readonly newlyAppendedIds: readonly number[];
  },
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
  const existing = previous.flatMap((warning) => {
    const report = byId.get(warning.eventId);
    if (report === undefined || !live(report)) return [];
    const targets = warning.targets.filter(
      ({ characterId, localSystemId }) => validTargets.get(characterId) === localSystemId,
    );
    return targets.length ? [{ ...warning, targets }] : [];
  });
  const appended = new Set(scan.newlyAppendedIds);
  if (appended.size === 0 || continuous.length === 0) return existing;
  const immediatelyPrior = new Set(previous.map(({ eventId }) => eventId));
  const gateDistances = new Map<number, ReadonlyMap<number, number>>();
  const newWarnings = scan.reports.flatMap((report) => {
    if (!appended.has(report.id) || immediatelyPrior.has(report.id) || !live(report)) return [];
    const targets = continuous.flatMap(({ characterId, systemId }) => {
      let distances = gateDistances.get(systemId);
      if (distances === undefined) {
        distances = jumpDistances(stargates, systemId);
        gateDistances.set(systemId, distances);
      }
      const distance = distances.get(report.systemId);
      return distance !== undefined && distance <= maxJumps
        ? [{ characterId, localSystemId: systemId }]
        : [];
    });
    return targets.length ? [{ eventId: report.id, systemId: report.systemId, targets }] : [];
  });
  return [...newWarnings, ...existing];
}
