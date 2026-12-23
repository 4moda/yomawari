import { describe, expect, it } from "vitest";
import { type IntelLine, type IntelPilot, mergeReports, seeIntel } from "./intel-merge.service";
import type { Report, ReportPilot, Sighting } from "./report.value";

const SABRE = { shipTypeId: 22456, shipGroupId: 541, shipName: "Sabre" };
const LOKI = { shipTypeId: 29990, shipGroupId: 963, shipName: "Loki" };

const named = (characterId: number, friendly = false): IntelPilot => ({
  characterId,
  name: `Pilot ${String(characterId)}`,
  corporationId: null,
  corporationName: null,
  allianceId: null,
  allianceName: null,
  friendly,
});
const line = (at: number, said: Partial<IntelLine> = {}): IntelLine => ({
  id: String(at),
  systemId: 1,
  at,
  status: "sighting",
  pilots: [],
  ships: [],
  count: null,
  ...said,
});

/** A killmail side of the pilots, each in a Sabre, seen at `at`. */
const side = (at: number, ...ids: number[]): Sighting => ({
  at,
  count: ids.length,
  ships: ids.length === 0 ? [] : [{ ...SABRE, count: ids.length }],
  pilots: ids.map(
    (characterId) => ({ ...SABRE, characterId, name: null, seenAt: at }) as ReportPilot,
  ),
});
const kill = (
  systemId: number,
  enemies: Sighting | null,
  losses: Sighting | null = null,
): Report => ({ systemId, enemies, losses });

const merge = (lines: IntelLine[], kills: Report[] = []) =>
  mergeReports(kills, lines, seeIntel(new Map(), lines, 0));
/** The intel of the only report. */
const intelOf = (lines: IntelLine[]) => merge(lines)[0]?.intel;

it("adds the notes of a line that names nobody, and replaces them with one that does", () => {
  const atGate = line(100, { pilots: [named(1)], notes: ["gate"], gateSystemId: 2 });
  const bubble = line(110, { notes: ["bubble", "gate"], gateSystemId: null });

  expect(intelOf([atGate, bubble])).toMatchObject({ notes: ["gate", "bubble"], gateSystemId: 2 });

  const moved = intelOf([atGate, bubble, line(120, { pilots: [named(3)], notes: [] })]);
  expect(moved).not.toHaveProperty("notes");
  expect(moved).not.toHaveProperty("gateSystemId");
});

it("preserves only the exact named and hull-omitted UTC for historical browser context", () => {
  const reportedAtUtc = "2026-12-18T10:01:30Z";
  const namedWithoutHull = line(100, { reportedAtUtc, pilots: [named(1)] });
  expect(
    intelOf([namedWithoutHull, line(120, { reportedAtUtc: "2026-12-18T10:02:30Z" })]),
  ).toMatchObject({ at: 120, hullOmittedAtUtc: reportedAtUtc });
  expect(
    intelOf([namedWithoutHull, line(120, { status: "notVisible" })])?.hullOmittedAtUtc,
  ).toBeUndefined();
  expect(
    intelOf([namedWithoutHull, line(120, { status: "clear" })])?.hullOmittedAtUtc,
  ).toBeUndefined();
  expect(
    intelOf([
      {
        ...namedWithoutHull,
        pilots: [named(1), named(2, true)],
        ships: [{ ...SABRE, count: 1 }],
      },
    ])?.hullOmittedAtUtc,
  ).toBeUndefined();
});

describe("previous explicit Intel hulls", () => {
  const now = 10 * 60_000;
  const previous = line(now - 2 * 60_000, {
    pilots: [named(1)],
    ships: [{ ...SABRE, count: 1 }],
    reportedAtUtc: "2026-12-18T10:01:30Z",
  });
  const next = line(now - 30_000, { systemId: 2, pilots: [named(1)], count: 2 });
  const current = (
    lines: IntelLine[],
    confirmedLosses: readonly {
      at?: number;
      lossAtUtc: number;
      victim: { characterId: number };
    }[] = [],
    clock = now,
  ) =>
    mergeReports([], lines, seeIntel(new Map(), lines, 0), {
      now: clock,
      confirmedLosses,
    }).find(({ systemId }) => systemId === 2)?.intel;

  it("carries one exact prior fact without making it the current hull or changing counts", () => {
    const result = current([next, previous]);
    expect(result).toMatchObject({
      count: 3,
      ships: [],
      pilots: [{ characterId: 1, shipName: null, shipTypeId: null }],
      previousHulls: {
        1: { shipName: "Sabre", systemId: 1, reportedAtUtc: "2026-12-18T10:01:30Z" },
      },
    });
  });

  it("uses per-pilot facts only when a multi-pilot report lists no hulls at all", () => {
    const second = { ...previous, pilots: [named(2)], ships: [{ ...LOKI, count: 1 }] };
    const group = { ...next, pilots: [named(1), named(2), named(3)] };
    const hints = current([previous, second, group])?.previousHulls;
    expect(hints).toMatchObject({ 1: { shipName: "Sabre" }, 2: { shipName: "Loki" } });
    expect(hints?.[3]).toBeUndefined();
    expect(
      current([previous, second, { ...group, ships: [{ ...SABRE, count: 1 }] }])?.previousHulls,
    ).toBeUndefined();
  });

  it("never treats ambiguous or no-visual lines as previous facts or overrides a present current hull", () => {
    for (const rejected of [
      { ...previous, count: 1 },
      { ...previous, pilots: [named(1), named(2)] },
      { ...previous, pilots: [{ ...named(2), name: named(1).name }] },
      { ...previous, status: "notVisible" as const },
      { ...previous, status: "clear" as const },
    ]) {
      expect(current([rejected, next])?.previousHulls).toBeUndefined();
    }
    for (const withheld of [
      { ...next, pilots: [named(1), named(2, true)], ships: [{ ...LOKI, count: 1 }] },
      { ...next, ships: [{ ...LOKI, count: 1 }] },
      { ...next, status: "notVisible" as const },
    ]) {
      expect(current([previous, withheld])?.previousHulls).toBeUndefined();
    }
    expect(
      current([previous, { ...next, count: null, ships: [{ ...LOKI, count: 1 }] }])?.pilots[0],
    ).toMatchObject({ shipName: "Loki" });
  });

  it("never renews the timestamp from ship-omitted repeats or nameless updates, and expires the fact", () => {
    const nameless = line(now - 10_000, { systemId: 2 });
    const omitted = line(now - 5000, { systemId: 2, pilots: [named(1)] });
    for (const recent of [nameless, omitted]) {
      expect(current([previous, next, recent])?.previousHulls).toEqual(
        current([previous, next])?.previousHulls,
      );
      expect(
        current([previous, next, recent], [], now + 3 * 60_000)?.previousHulls,
      ).toBeUndefined();
    }
  });

  it("drops earlier facts across a clear or same-time ambiguity", () => {
    const newer = {
      ...previous,
      at: previous.at + 5000,
      systemId: 3,
      ships: [{ ...LOKI, count: 1 }],
    };
    expect(current([previous, newer, next])?.previousHulls).toMatchObject({
      1: { shipName: "Loki", systemId: 3 },
    });
    expect(current([previous, { ...newer, at: previous.at }, next])?.previousHulls).toBeUndefined();
    expect(
      current([previous, newer, line(now - 50_000, { systemId: 3, status: "clear" }), next])
        ?.previousHulls,
    ).toBeUndefined();
    expect(
      current([previous, next, line(now - 20_000, { systemId: 2, status: "clear" })])
        ?.previousHulls,
    ).toBeUndefined();
    expect(current([{ ...previous, systemId: 2 }, next])?.previousHulls).toBeUndefined();
  });

  it("compares exact-character losses in raw UTC, rejecting same-second ambiguous losses", () => {
    const before = Date.parse("2026-12-18T10:01:29.990Z");
    const sameSecond = Date.parse("2026-12-18T10:01:30.010Z");
    const after = Date.parse("2026-12-18T10:03:35Z");
    // Apparent display-clock order is reversed in both cases due to independent corrections.
    expect(
      current(
        [previous, next],
        [{ at: previous.at + 5000, lossAtUtc: before, victim: { characterId: 1 } }],
      )?.previousHulls,
    ).toBeDefined();
    for (const lossAtUtc of [sameSecond, after]) {
      expect(
        current(
          [previous, next],
          [{ at: previous.at - 5000, lossAtUtc, victim: { characterId: 1 } }],
        )?.previousHulls,
      ).toBeUndefined();
      expect(
        current(
          [previous, next],
          [{ at: previous.at - 5000, lossAtUtc, victim: { characterId: 2 } }],
        )?.previousHulls,
      ).toBeDefined();
    }
  });
});

describe("mergeReports: what one line says", () => {
  it.each([
    ["names", { pilots: [named(1), named(2)] }, 2],
    ["a name and +N", { pilots: [named(1)], count: 3 }, 4],
    ["+N alone", { count: 12 }, 12],
    ["ships alone", { ships: [{ ...LOKI, count: 3 }] }, 3],
    ["a ship and +N", { ships: [{ ...SABRE, count: 1 }], count: 3 }, 4],
    ["names and fewer ships", { pilots: [named(1), named(2)], ships: [{ ...SABRE, count: 1 }] }, 2],
    ["nothing but the system", {}, 0],
  ])("counts %s", (_, said, count) => {
    expect(intelOf([line(100, said)])?.count).toBe(count);
  });

  it("reads one name with one ship as that pilot's ship", () => {
    const one = intelOf([line(100, { pilots: [named(1)], ships: [{ ...SABRE, count: 1 }] })]);
    const two = intelOf([
      line(100, { pilots: [named(1), named(2)], ships: [{ ...SABRE, count: 1 }] }),
    ]);

    expect(one?.pilots[0]).toMatchObject({ ...SABRE, link: null, seenAt: 100 });
    expect(one?.pilots[0]).not.toHaveProperty("friendly");
    expect(two?.pilots.map(({ shipName }) => shipName)).toEqual([null, null]);
    expect(two?.ships).toEqual([{ ...SABRE, count: 1 }]);
  });

  it("takes no ships from a line with a friend, only the other names and +N", () => {
    const said = { pilots: [named(1), named(2, true)], ships: [{ ...LOKI, count: 2 }], count: 3 };

    const intel = intelOf([line(100, said)]);

    expect(intel).toMatchObject({ count: 4, ships: [] });
    expect(intel?.pilots.map(({ characterId }) => characterId)).toEqual([1]);
  });

  it("says nothing of enemies for a line of friends without +N", () => {
    const said = { pilots: [named(2, true)], ships: [{ ...LOKI, count: 1 }] };

    expect(merge([line(100, said)])).toEqual([]);
    // Nor does it replace what was known.
    expect(intelOf([line(50, { count: 2 }), line(100, said)])).toMatchObject({ at: 50, count: 2 });
  });
});

describe("mergeReports: the newest information", () => {
  it("replaces what was known about a system", () => {
    const intel = intelOf([
      line(200, { ships: [{ ...SABRE, count: 1 }] }),
      line(100, { pilots: [named(1), named(2)], status: "notVisible" }),
    ]);

    expect(intel).toMatchObject({ at: 200, id: "200", count: 1, pilots: [], notVisible: false });
  });

  it("keeps who was there when a line names nobody: nv only makes them unseen", () => {
    const intel = intelOf([line(100, { pilots: [named(1)] }), line(200, { status: "notVisible" })]);

    expect(intel).toMatchObject({ at: 200, count: 1, notVisible: true });
    expect(intel?.pilots[0]).toMatchObject({ characterId: 1, seenAt: 200 });
  });

  it("removes what was seen before a clr, by intel or killmails, but not losses", () => {
    const clear = line(200, { status: "clear" });
    const kills = [kill(1, side(150, 1), side(150, 2))];

    const [report] = merge([clear], kills);

    expect(report).toEqual({ systemId: 1, enemies: null, losses: side(150, 2) });
  });

  it("keeps the killers seen after a clr", () => {
    const both = {
      at: 300,
      count: 2,
      ships: [{ ...SABRE, count: 2 }],
      pilots: [...side(300, 1).pilots, ...side(100, 2).pilots],
    };

    const [report] = merge([line(200, { status: "clear" })], [kill(1, both)]);

    expect(report?.enemies).toEqual(side(300, 1));
  });

  it("keeps killmails and intel apart in one system", () => {
    const [report] = merge([line(200, { count: 5 })], [kill(1, side(100, 1, 2))]);

    expect(report?.enemies?.count).toBe(2);
    expect(report?.intel?.count).toBe(5);
  });

  it("orders the systems by the newest of either", () => {
    const reports = merge([line(200, { systemId: 2 })], [kill(1, side(100, 1))]);

    expect(reports.map(({ systemId }) => systemId)).toEqual([2, 1]);
  });
});

describe("mergeReports: a pilot is only where they were seen last", () => {
  it("leaves the system of an older kill, as killer or loss", () => {
    const kills = [kill(1, side(100, 1, 2), side(100, 3))];
    const moved = line(200, { systemId: 2, pilots: [named(1), named(3)] });

    const report = merge([moved], kills).find(({ systemId }) => systemId === 1);

    expect(report?.enemies).toEqual(side(100, 2));
    expect(report?.losses).toBeNull();
  });

  it("leaves older intel for a newer kill", () => {
    const lines = [line(100, { pilots: [named(1)], ships: [{ ...SABRE, count: 1 }] })];

    const reports = merge(lines, [kill(2, side(200, 1))]);

    expect(reports.map(({ systemId }) => systemId)).toEqual([2]);
  });

  it("takes one off the intel for each who left, and drops ships that no longer fit", () => {
    const lines = [
      line(100, { pilots: [named(1), named(2)], ships: [{ ...LOKI, count: 2 }] }),
      line(200, { systemId: 2, pilots: [named(1)] }),
    ];

    const intel = merge(lines).find(({ systemId }) => systemId === 1)?.intel;

    expect(intel).toMatchObject({ count: 1, ships: [] });
    expect(intel?.pilots.map(({ characterId }) => characterId)).toEqual([2]);
  });

  it("remembers where a pilot was after that line is gone", () => {
    const seen = seeIntel(new Map(), [line(200, { systemId: 2, pilots: [named(1)] })], 0);
    // The next answer: a clr removed that line.
    const later = seeIntel(seen, [line(300, { systemId: 2, status: "clear" })], 0);

    expect(mergeReports([kill(1, side(100, 1))], [], later)).toEqual([]);
    // Forgotten once it is older than a report stays.
    expect(seeIntel(later, [], 200).size).toBe(0);
  });

  it.each([
    ["nv", { status: "notVisible" as const }],
    ["the system alone", {}],
  ])("counts from when they were named, not from a later %s", (_, said) => {
    const bob = { pilots: [named(1)] };
    const moved = line(200, { ...bob, systemId: 2 });

    const reports = merge([line(100, { pilots: [named(1), named(2)] }), moved, line(300, said)]);

    const intel = reports.find(({ systemId }) => systemId === 1)?.intel;
    expect(intel).toMatchObject({ at: 300, count: 1 });
    expect(intel?.pilots.map(({ characterId }) => characterId)).toEqual([2]);
  });

  it("still tells of someone, unnamed, for a line after the only one named had left", () => {
    const bob = { pilots: [named(1)] };
    const lines = [line(100, bob), line(200, { ...bob, systemId: 2 })];

    const reports = merge([...lines, line(300, { status: "notVisible" })]);

    expect(reports.find(({ systemId }) => systemId === 1)?.intel).toMatchObject({
      at: 300,
      count: 0,
      pilots: [],
      notVisible: true,
    });
  });

  it("drops the system when they left after its last line", () => {
    const bob = { pilots: [named(1)] };

    const reports = merge([
      line(100, bob),
      line(200, { status: "notVisible" }),
      line(300, { ...bob, systemId: 2 }),
    ]);

    expect(reports.map(({ systemId }) => systemId)).toEqual([2]);
  });

  it("does not take a clr that names a pilot as a sighting of them: intel", () => {
    const lines = [
      line(100, { systemId: 2, pilots: [named(1)] }),
      line(200, { status: "clear", pilots: [named(1)] }),
    ];

    const reports = merge(lines);

    expect(reports.map(({ systemId }) => systemId)).toEqual([2]);
    expect(reports[0]?.intel?.count).toBe(1);
  });

  it("does not take a clr that names a pilot as a sighting of them: killmail", () => {
    const [report] = merge(
      [line(200, { status: "clear", pilots: [named(1)] })],
      [kill(2, side(100, 1))],
    );

    expect(report).toEqual(kill(2, side(100, 1)));
  });

  it("does not move a friend", () => {
    const seen = seeIntel(new Map(), [line(100, { pilots: [named(1, true)] })], 0);

    expect(seen.size).toBe(0);
  });
});
