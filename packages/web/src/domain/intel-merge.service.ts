import {
  type IntelSighting,
  newestAt,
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
  readonly status: "sighting" | "notVisible" | "clear";
  readonly pilots: readonly IntelPilot[];
  /** The ships written, by type. */
  readonly ships: readonly ReportShipCount[];
  /** The "+N" or "xN" written: people besides those named. */
  readonly count: number | null;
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
  readonly id: string;
  readonly notVisible: boolean;
}

/**
 * The newest information of each system: each line replaces what was known before, except one that
 * names nobody (a system alone, "nv"), which only makes it newer. "clr" lines are not here: the
 * server has removed what they clear.
 */
function newestBySystem(lines: readonly IntelLine[]): Map<number, State> {
  const states = new Map<number, State>();
  for (const line of [...lines].sort((a, b) => a.at - b.at)) {
    const said = line.status === "clear" ? null : saidOf(line);
    if (said === null) continue;
    const before = states.get(line.systemId);
    const { at, id, status } = line;
    states.set(line.systemId, {
      ...(before && namesNobody(said) ? before : { ...said, saidAt: at }),
      at,
      id,
      notVisible: status === "notVisible",
    });
  }
  return states;
}

const shipCount = (ships: readonly ReportShipCount[]) =>
  ships.reduce((sum, { count }) => sum + count, 0);

/**
 * The system's intel as a sighting. `movedSince` tells who has been seen elsewhere since a time:
 * each takes one off the number, and when none is left the sighting goes (null). A line that named
 * nobody after one had left still tells of someone, of unknown number.
 */
function intelSighting(
  state: State,
  movedSince: (characterId: number, time: number) => boolean,
): IntelSighting | null {
  const { at, saidAt, id, notVisible } = state;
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
    return leftBefore ? { at, id, notVisible, count: 0, ships: [], pilots: [] } : null;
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
  return { at, id, notVisible, count, ships, pilots };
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
          : intelSighting(state, (characterId, time) => elsewhere(characterId, systemId, time));
      if (enemies === null && losses === null && sighting === null) return [];
      return [{ systemId, enemies, losses, ...(sighting && { intel: sighting }) }];
    })
    .sort((a, b) => newestAt(b) - newestAt(a));
}
