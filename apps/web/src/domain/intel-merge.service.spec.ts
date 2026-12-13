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
