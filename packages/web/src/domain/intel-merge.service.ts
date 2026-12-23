import type { IntelNote } from "@yomawari/shared/domain/intel/intel-report.value";
import {
  type IntelSighting,
  newestAt,
  type PreviousHullSighting,
  type Report,
  type ReportPilot,
  type ReportShipCount,
  type Sighting,
} from "./report.value";
import { shipKey } from "./report-rows.service";

// How intel chat and killmails become one set of reports (docs/domain/contexts.md, "Report").

/** A character an intel line names. */
export type IntelPilot = Omit<
  ReportPilot,
  "characterId" | "shipTypeId" | "shipGroupId" | "shipName" | "link" | "seenAt"
> & { readonly characterId: number; readonly friendly: boolean };

/** What one intel line, or a few of one speaker, said, on this computer's clock. */
export interface IntelLine {
  readonly id: string;
  readonly systemId: number;
  readonly at: number;
  /** The unadjusted report timestamp for EVE Time, if supplied by the Intel source. */
  readonly reportedAtUtc?: string;
  readonly status: "sighting" | "notVisible" | "clear";
  readonly pilots: readonly IntelPilot[];
  /** The ships written, by type. */
  readonly ships: readonly ReportShipCount[];
  /** The "+N" or "xN" written: people besides those named. */
  readonly count: number | null;
  readonly notes?: readonly IntelNote[];
  /** The other end of the gate the enemy is at; null when not named. */
  readonly gateSystemId?: number | null;
}

/** Where each enemy that intel named was seen last. */
export type Seen = ReadonlyMap<number, { readonly systemId: number; readonly at: number }>;

/**
 * `previous` with the enemies of `lines`, without those seen at or before `since`. Kept from answer
 * to answer: a "clr" removes a line, but the pilot it named has still been there. A "clr" line is
 * not a sighting of anyone it names.
 */
export function seeIntel(previous: Seen, lines: readonly IntelLine[], since: number): Seen {
  const seen = new Map([...previous].filter(([, { at }]) => at > since));
  for (const { systemId, at, status, pilots } of lines) {
    if (status === "clear") continue;
    for (const { characterId, friendly } of pilots) {
      if (!friendly && at > since && at > (seen.get(characterId)?.at ?? 0)) {
        seen.set(characterId, { systemId, at });
      }
    }
  }
  return seen;
}

/** What a line says about enemies; null when it is about friends only. */
interface Said {
  readonly pilots: readonly IntelPilot[];
  readonly ships: readonly ReportShipCount[];
  readonly others: number;
}

/**
 * With a friend in the line, its ships cannot be told apart from the friend's, so none are taken:
 * only the other names and the "+N" are. A line that then has neither says nothing of enemies.
 */
function saidOf({ pilots, ships, count }: IntelLine): Said | null {
  const enemies = pilots.filter(({ friendly }) => !friendly);
  const others = count ?? 0;
  if (enemies.length === pilots.length) return { pilots: enemies, ships, others };
  return enemies.length + others === 0 ? null : { pilots: enemies, ships: [], others };
}

const namesNobody = ({ pilots, ships, others }: Said) =>
  pilots.length === 0 && ships.length === 0 && others === 0;

interface State extends Said {
  readonly at: number;
  /** When what is said of the enemies was said: `at` can be a later line that named nobody. */
  readonly saidAt: number;
  readonly saidAtUtc?: string;
  readonly acceptsPreviousHull: boolean;
  readonly id: string;
  readonly notVisible: boolean;
  readonly notes: readonly IntelNote[];
  readonly gateSystemId: number | null;
}

/**
 * The newest information of each system: each line replaces what was known before, except one that
 * names nobody (a system alone, "nv"), which only makes it newer and adds its notes. "clr" lines are not here: the
 * server has removed what they clear.
 */
function newestBySystem(lines: readonly IntelLine[]): Map<number, State> {
  const states = new Map<number, State>();
  for (const line of [...lines].sort((a, b) => a.at - b.at)) {
    const said = line.status === "clear" ? null : saidOf(line);
    if (said === null) continue;
    const before = states.get(line.systemId);
    const { at, id, status, notes = [], gateSystemId = null } = line;
    const kept = namesNobody(said) ? before : undefined;
    states.set(line.systemId, {
      ...(kept
        ? kept
        : {
            ...said,
            saidAt: at,
            ...(line.reportedAtUtc === undefined ? {} : { saidAtUtc: line.reportedAtUtc }),
            acceptsPreviousHull: status === "sighting" && line.ships.length === 0,
          }),
      at,
      id,
      notVisible: status === "notVisible",
      notes: [...new Set([...(kept?.notes ?? []), ...notes])],
      gateSystemId: gateSystemId ?? kept?.gateSystemId ?? null,
    });
  }
  return states;
}

const shipCount = (ships: readonly ReportShipCount[]) =>
  ships.reduce((sum, { count }) => sum + count, 0);

const PREVIOUS_HULL_MS = 5 * 60_000;

interface PreviousHullOptions {
  readonly now: number;
  readonly confirmedLosses: readonly {
    readonly lossAtUtc?: number;
    readonly victim: Pick<ReportPilot, "characterId">;
  }[];
}

function previousHulls(
  lines: readonly IntelLine[],
  cleared: ReadonlyMap<number, number>,
  { now, confirmedLosses }: PreviousHullOptions,
) {
  const recent = new Map<number, PreviousHullSighting[]>();
  for (const { status, pilots, ships, count, systemId, at, reportedAtUtc } of lines) {
    const [pilot] = pilots;
    const [ship] = ships;
    if (
      status !== "sighting" ||
      pilots.length !== 1 ||
      !pilot ||
      pilot.friendly ||
      (count ?? 0) !== 0 ||
      ships.length !== 1 ||
      ship?.count !== 1 ||
      ship.shipTypeId === null ||
      !ship.shipName ||
      at <= now - PREVIOUS_HULL_MS ||
      at > now ||
      reportedAtUtc === undefined ||
      !Number.isFinite(Date.parse(reportedAtUtc))
    )
      continue;
    const matched = recent.get(pilot.characterId) ?? [];
    matched.push({ shipName: ship.shipName, systemId, at, reportedAtUtc });
    recent.set(pilot.characterId, matched);
  }
  const losses = new Map<number, number>();
  for (const { victim, lossAtUtc } of confirmedLosses) {
    if (
      victim.characterId !== null &&
      lossAtUtc !== undefined &&
      Number.isFinite(lossAtUtc) &&
      lossAtUtc > (losses.get(victim.characterId) ?? -Infinity)
    )
      losses.set(victim.characterId, lossAtUtc);
  }
  return (characterId: number, systemId: number, namedAt: number): PreviousHullSighting | null => {
    const facts = recent.get(characterId);
    if (!facts || !Number.isSafeInteger(characterId) || characterId <= 0) return null;
    const latest = facts.reduce((own, candidate) => (candidate.at > own.at ? candidate : own));
    const loss = losses.get(characterId);
    // The two sources can use different clock corrections; only raw UTC is comparable here.
    // Within one timestamped second we don't know whether the loss preceded the sighting.
    const lostSince =
      loss !== undefined &&
      Math.floor(loss / 1000) >= Math.floor(Date.parse(latest.reportedAtUtc) / 1000);
    if (
      latest.at >= namedAt ||
      latest.systemId === systemId ||
      latest.at <= (cleared.get(latest.systemId) ?? -Infinity) ||
      lostSince ||
      namedAt <= (cleared.get(systemId) ?? -Infinity) ||
      facts.some(
        (fact) =>
          fact.at === latest.at &&
          (fact.shipName !== latest.shipName || fact.systemId !== latest.systemId),
      )
    )
      return null;
    return latest;
  };
}

/**
 * The system's intel as a sighting. `movedSince` tells who has been seen elsewhere since a time:
 * each takes one off the number, and when none is left the sighting goes (null). A line that named
 * nobody after one had left still tells of someone, of unknown number.
 */
function intelSighting(
  state: State,
  movedSince: (characterId: number, time: number) => boolean,
  getPreviousHull:
    ((characterId: number, namedAt: number) => PreviousHullSighting | null) | undefined,
  clearedAt: number,
): IntelSighting | null {
  const { at, saidAt, id, notVisible, notes, gateSystemId } = state;
  const extra = {
    ...(notes.length > 0 && { notes }),
    ...(gateSystemId !== null && { gateSystemId }),
  };
  const moved = (characterId: number) => movedSince(characterId, saidAt);
  const stayed = state.pilots.filter(({ characterId }) => !moved(characterId));
  const gone = state.pilots.length - stayed.length;
  // One name and one ship alone are read as that pilot's ship.
  const [ship] = state.ships;
  const paired = state.pilots.length === 1 && state.others === 0 && shipCount(state.ships) === 1;
  const said = Math.max(state.pilots.length, shipCount(state.ships)) + state.others;
  const count = paired && gone > 0 ? 0 : said - gone;
  if (gone > 0 && count === 0) {
    const leftBefore = state.pilots.some(({ characterId }) => !movedSince(characterId, at));
    return leftBefore ? { at, id, notVisible, ...extra, count: 0, ships: [], pilots: [] } : null;
  }
  const pilots = stayed.map((pilot): ReportPilot => ({
    characterId: pilot.characterId,
    name: pilot.name,
    corporationId: pilot.corporationId,
    corporationName: pilot.corporationName,
    allianceId: pilot.allianceId,
    allianceName: pilot.allianceName,
    ticker: pilot.ticker ?? null,
    shipTypeId: (paired && ship?.shipTypeId) || null,
    shipGroupId: (paired && ship?.shipGroupId) || null,
    shipName: (paired && ship?.shipName) || null,
    link: null,
    seenAt: at,
  }));
  // More ships than people left: which of them went cannot be told, so none are listed.
  const ships = shipCount(state.ships) > count ? [] : state.ships;
  const unknownHullSighting = state.acceptsPreviousHull && !notVisible && saidAt > clearedAt;
  const historical =
    unknownHullSighting && getPreviousHull
      ? Object.fromEntries(
          stayed.flatMap(({ characterId }) => {
            const fact = getPreviousHull(characterId, saidAt);
            return fact === null ? [] : [[characterId, fact] as const];
          }),
        )
      : {};
  return {
    at,
    id,
    notVisible,
    ...extra,
    count,
    ships,
    pilots,
    ...(Object.keys(historical).length > 0 && { previousHulls: historical }),
    ...(unknownHullSighting &&
      pilots.length > 0 &&
      state.saidAtUtc !== undefined && {
        hullOmittedAtUtc: state.saidAtUtc,
      }),
  };
}

/**
 * A killmail side without the pilots that `gone` picks; null when none is left. The others are
 * counted off by one each, which keeps those the server did not list.
 */
function without(side: Sighting | null, gone: (pilot: ReportPilot) => boolean): Sighting | null {
  if (side === null) return null;
  const pilots = side.pilots.filter((pilot) => !gone(pilot));
  const removed = side.pilots.filter(gone);
  if (removed.length === 0) return side;
  const ships = side.ships
    .map((ship) => ({
      ...ship,
      count: ship.count - removed.filter((pilot) => shipKey(pilot) === shipKey(ship)).length,
    }))
    .filter(({ count }) => count > 0);
  if (pilots.length === 0) return null;
  const at = Math.max(...pilots.map(({ seenAt }) => seenAt));
  return { at, count: side.count - removed.length, ships, pilots };
}

/**
 * The reports of killmails (`kills`) with intel added, newest first:
 * - a pilot is only in the system where they were seen last, by either;
 * - a "clr" removes the enemies seen in its system up to then, by either (losses stay);
 * - in one system, killmails and intel stay apart, and are never added up.
 */
export function mergeReports(
  kills: readonly Report[],
  lines: readonly IntelLine[],
  seen: Seen,
  hulls?: PreviousHullOptions,
): Report[] {
  const where = new Map(seen);
  for (const { systemId, enemies, losses } of kills) {
    for (const { characterId, seenAt } of [...(enemies?.pilots ?? []), ...(losses?.pilots ?? [])]) {
      if (characterId !== null && seenAt > (where.get(characterId)?.at ?? 0)) {
        where.set(characterId, { systemId, at: seenAt });
      }
    }
  }
  const elsewhere = (characterId: number | null, systemId: number, at: number) => {
    const last = characterId === null ? undefined : where.get(characterId);
    return last !== undefined && last.systemId !== systemId && last.at > at;
  };
  const clearedAt = new Map<number, number>();
  for (const { systemId, status, at } of lines) {
    if (status === "clear") clearedAt.set(systemId, Math.max(at, clearedAt.get(systemId) ?? 0));
  }
  const previous = hulls && previousHulls(lines, clearedAt, hulls);

  const intel = newestBySystem(lines);
  const bySystem = new Map(kills.map((report) => [report.systemId, report]));
  return [...new Set([...bySystem.keys(), ...intel.keys()])]
    .flatMap((systemId): Report[] => {
      const kill = bySystem.get(systemId);
      const cleared = clearedAt.get(systemId) ?? -Infinity;
      const enemies = without(
        kill?.enemies ?? null,
        ({ characterId, seenAt }) => seenAt <= cleared || elsewhere(characterId, systemId, seenAt),
      );
      const losses = without(kill?.losses ?? null, ({ characterId, seenAt }) =>
        elsewhere(characterId, systemId, seenAt),
      );
      const state = intel.get(systemId);
      const sighting =
        state === undefined
          ? null
          : intelSighting(
              state,
              (characterId, time) => elsewhere(characterId, systemId, time),
              previous && ((characterId, namedAt) => previous(characterId, systemId, namedAt)),
              cleared,
            );
      if (enemies === null && losses === null && sighting === null) return [];
      return [{ systemId, enemies, losses, ...(sighting && { intel: sighting }) }];
    })
    .sort((a, b) => newestAt(b) - newestAt(a));
}
