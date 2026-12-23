import { describe, expect, it } from "vitest";
import {
  byAttackers,
  type KillRecord,
  ageMinutes,
  currentReports,
  enemySighting,
  formatAge,
  freshness,
  newestEnemies,
  type Report,
  sameAges,
  shareReports,
  type Sighting,
} from "./report.value";

const NOW = 10_000_000;
const MINUTE = 60_000;
const seen = (minutesAgo: number): Sighting => ({
  at: NOW - minutesAgo * MINUTE,
  count: 1,
  ships: [],
  pilots: [],
});
const report = (
  systemId: number,
  enemies: Sighting | null,
  losses: Sighting | null = null,
): Report => ({ systemId, enemies, losses });

describe("report", () => {
  it.each([
    [5, [0, 1, 2, 4]],
    [10, [0, 2, 5, 8]],
    [15, [0, 3, 7, 12]],
    [30, [0, 6, 14, 24]],
  ])("gets older in four steps over %i minutes", (lifetime, starts) => {
    const at = (minutes: number) => freshness(NOW - minutes * MINUTE, NOW, lifetime);

    expect(starts.map(at)).toEqual(["new", "recent", "older", "stale"]);
    // Just before each step it is still the one before.
    expect(starts.slice(1).map((start) => at(start - 0.01))).toEqual(["new", "recent", "older"]);
  });

  it("counts whole minutes, never below zero", () => {
    expect(ageMinutes(NOW - 2.9 * MINUTE, NOW)).toBe(2);
    expect(ageMinutes(NOW + MINUTE, NOW)).toBe(0);
  });

  it("drops each side after the lifetime, and orders the newest first", () => {
    const gone = seen(10);

    const result = currentReports(
      [report(1, seen(8), null), report(2, gone, seen(2)), report(3, gone, null)],
      NOW,
      10,
    );

    expect(result).toEqual([report(2, null, seen(2)), report(1, seen(8), null)]);
  });
});

describe("shareReports", () => {
  const known = [report(1, seen(1)), report(2, seen(2))];

  it("is the list from before when nothing changed", () => {
    expect(shareReports(known, [report(1, seen(1)), report(2, seen(2))])).toBe(known);
  });

  it("keeps the object of a report that did not change", () => {
    const next = shareReports(known, [report(2, seen(0)), report(1, seen(1))]);

    expect(next).toEqual([report(2, seen(0)), report(1, seen(1))]);
    expect(next[1]).toBe(known[0]);
  });
});

describe("sameAges", () => {
  it("holds until a side gets a minute older", () => {
    const both = report(1, seen(1), seen(2.5));

    expect(sameAges(both, NOW, NOW + 20_000)).toBe(true);
    expect(sameAges(both, NOW, NOW + 40_000)).toBe(false);
  });
});

describe("intel in a report", () => {
  const intel = { ...seen(2), notVisible: false, id: "a" };
  const withIntel = (enemies: Sighting | null): Report => ({ ...report(1, enemies), intel });

  it("shows the newer of killmails and intel", () => {
    expect(newestEnemies(withIntel(seen(3)))?.side).toBe(intel);
    expect(newestEnemies(withIntel(seen(1)))?.intel).toBeNull();
    // As new: the killmail.
    expect(newestEnemies(withIntel(seen(2)))?.intel).toBeNull();
    expect(newestEnemies(report(1, null, seen(1)))).toBeNull();
  });

  it("goes when it is as old as a report stays", () => {
    expect(currentReports([withIntel(null)], NOW, 10)).toHaveLength(1);
    expect(currentReports([withIntel(null)], NOW, 2)).toEqual([]);
  });
});

describe("byAttackers", () => {
  const kill = (killmailId: number, ...pilots: number[]): KillRecord => ({
    killmailId,
    systemId: 30000142,
    at: 0,
    pod: null,
    victim: {} as KillRecord["victim"],
    attackers: {
      at: 0,
      count: pilots.length,
      friendlyCount: 0,
      ships: [],
      pilots: pilots.map((characterId) => ({ characterId }) as KillRecord["victim"]),
    },
  });

  it("puts the kills of the same attackers together, in the order given", () => {
    const groups = byAttackers([kill(1, 7, 8), kill(2, 9), kill(3, 8, 7), kill(4)]);

    expect(groups.map((group) => group.map(({ killmailId }) => killmailId))).toEqual([
      [1, 3],
      [2],
      [4],
    ]);
  });
  it("compares complete identities while still separating ship counts and legacy records", () => {
    const complete = (
      id: number,
      attackerIdentity: string,
      pilots: readonly number[],
      shipTypeId = 629,
    ): KillRecord => {
      const shown = kill(id, ...pilots);
      return {
        ...shown,
        attackerIdentity,
        attackers: {
          ...shown.attackers,
          count: 6,
          ships: [{ shipTypeId, shipGroupId: 26, shipName: null, count: 6, friendlyCount: 0 }],
        },
      };
    };
    const first = complete(1, "1,2,3,4,5,6", [1, 2, 3, 4, 5]);
    const same = complete(2, "1,2,3,4,5,6", [6, 1, 2, 3, 4]);
    const different = complete(3, "1,2,3,4,5,7", [1, 2, 3, 4, 5]);
    const otherShips = complete(4, "1,2,3,4,5,6", [1, 2, 3, 4, 5], 587);
    const incomplete: KillRecord = { ...kill(5, 1, 2, 3, 4, 5), attackers: first.attackers };
    expect(byAttackers([first, same, different, otherShips, incomplete])).toEqual([
      [first, same],
      [different],
      [otherShips],
      [incomplete],
    ]);
  });
});

describe("formatAge", () => {
  it.each([
    [0, "0:00"],
    [34_900, "0:34"],
    [154_000, "2:34"],
    [3_599_000, "59:59"],
    [3_723_000, "1:02:03"],
    [-5_000, "0:00"],
  ])("writes %i ms as %s", (ms, text) => {
    expect(formatAge(1_000_000, 1_000_000 + ms)).toBe(text);
  });
});

describe("enemySighting", () => {
  const ship = (shipTypeId: number, shipName: string, count: number, friendlyCount: number) => ({
    shipTypeId,
    shipGroupId: 541,
    shipName,
    count,
    friendlyCount,
  });

  it("returns null when everyone is friendly", () => {
    expect(
      enemySighting({
        playerCount: 2,
        friendlyCount: 2,
        ships: [ship(22456, "Sabre", 2, 2)],
        pilots: [
          { characterId: 1, friendly: true },
          { characterId: 2, friendly: true },
        ],
      }),
    ).toBeNull();
  });

  it("returns null when remaining count is zero or no non-friendly pilots are listed", () => {
    expect(
      enemySighting({
        playerCount: 1,
        friendlyCount: 1,
        ships: [ship(22456, "Sabre", 1, 1)],
        pilots: [{ characterId: 1, friendly: false }],
      }),
    ).toBeNull();
    expect(
      enemySighting({
        playerCount: 2,
        friendlyCount: 0,
        ships: [ship(22456, "Sabre", 2, 0)],
        pilots: [{ characterId: 1, friendly: true }],
      }),
    ).toBeNull();
  });

  it("subtracts friends from counts and drops ships with zero remaining enemies", () => {
    expect(
      enemySighting({
        playerCount: 5,
        friendlyCount: 3,
        ships: [ship(22456, "Sabre", 2, 2), ship(587, "Rifter", 2, 1), ship(629, "Rupture", 1, 0)],
        pilots: [
          { characterId: 1, friendly: false },
          { characterId: 2, friendly: false },
          { characterId: 3, friendly: true },
        ],
      }),
    ).toEqual({
      count: 2,
      ships: [
        { shipTypeId: 587, shipGroupId: 541, shipName: "Rifter", count: 1 },
        { shipTypeId: 629, shipGroupId: 541, shipName: "Rupture", count: 1 },
      ],
      pilots: [
        { characterId: 1, friendly: false },
        { characterId: 2, friendly: false },
      ],
    });
  });

  it("treats omitted friendly flag as non-friendly", () => {
    const pilot: { readonly characterId: number; readonly friendly?: boolean } = {
      characterId: 10,
    };
    expect(
      enemySighting({
        playerCount: 1,
        friendlyCount: 0,
        ships: [ship(587, "Rifter", 1, 0)],
        pilots: [pilot],
      }),
    ).toEqual({
      count: 1,
      ships: [{ shipTypeId: 587, shipGroupId: 541, shipName: "Rifter", count: 1 }],
      pilots: [pilot],
    });
  });
});
