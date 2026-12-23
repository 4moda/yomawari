import { describe, expect, it } from "vitest";
import {
  enemiesAbove,
  enemyAttackers,
  namedInKills,
  reportRows,
  shipKey,
  unlisted,
} from "./report-rows.service";
import type { KillRecord, ReportPilot, Sighting } from "./report.value";

const hurricane = { shipTypeId: 24702, shipGroupId: 419, shipName: "Hurricane" };
const perseverance = { shipTypeId: null, shipGroupId: null, shipName: "Perseverance" };
const pilot = (characterId: number | null, name: string | null) =>
  ({ ...hurricane, characterId, name }) as ReportPilot;

const sighting: Sighting = {
  at: 0,
  count: 10,
  ships: [
    { ...perseverance, count: 6 },
    { ...hurricane, count: 4 },
  ],
  pilots: [pilot(1, null), pilot(null, "Some Pilot"), pilot(null, null)],
};
const summary = () =>
  reportRows(sighting).map((row) =>
    row.kind === "pilot"
      ? [row.pilot.name ?? row.pilot.characterId, row.count]
      : [row.ship.shipName, row.count],
  );

describe("reportRows", () => {
  it("lists known pilots one by one, then the rest by ship", () => {
    expect(summary()).toEqual([
      [1, 1],
      ["Some Pilot", 1],
      ["Perseverance", 6],
      ["Hurricane", 2],
    ]);
  });

  it("tells ships apart by type, or by name without one", () => {
    expect([hurricane, perseverance].map(shipKey)).toEqual([24702, "Perseverance"]);
  });
});

describe("unlisted", () => {
  const rows = reportRows(sighting);

  it("counts those without a row", () => {
    expect(unlisted(sighting, rows.slice(0, 2), false)).toBe(8);
  });

  it("does not add intel's pilots and ships, which may be the same", () => {
    expect(unlisted(sighting, rows, true)).toBe(10 - 8);
  });
});

describe("the pilots whom kills name", () => {
  const attackers = (count: number, friendlyCount: number, pilots: ReportPilot[]) => ({
    at: 0,
    count,
    friendlyCount,
    ships: [{ ...hurricane, count, friendlyCount }],
    pilots,
  });
  const kill = (victim: ReportPilot, by: ReturnType<typeof attackers>) =>
    ({ victim, attackers: by }) as unknown as KillRecord;
  const some = [pilot(1, "One"), pilot(2, "Two"), pilot(3, "Three"), pilot(7, "Four")];
  const friend = { ...pilot(6, "Friend"), friendly: true };

  it("lists three enemies, and counts no friend among them or their ships", () => {
    expect(enemyAttackers(attackers(9, 2, some))).toEqual({
      count: 7,
      ships: [{ ...hurricane, count: 7 }],
      pilots: some.slice(0, 3),
    });
    expect(enemyAttackers(attackers(9, 2, some), 1)?.pilots).toEqual(some.slice(0, 1));
    expect(enemyAttackers(attackers(2, 1, [pilot(1, "One"), friend]))?.pilots).toHaveLength(1);
  });

  it("has no enemies when friends or NPCs did it alone", () => {
    expect(enemyAttackers(attackers(1, 1, [friend]))).toBeNull();
    expect(enemyAttackers(attackers(0, 0, []))).toBeNull();
  });

  it("names the listed enemies and the victims, but no one summed up or without a name", () => {
    const kills = [
      kill(pilot(4, "Lost"), attackers(4, 0, some)),
      kill(pilot(5, null), attackers(1, 1, [friend])),
      kill(pilot(null, "No id"), attackers(0, 0, [])),
    ];

    expect([...namedInKills(attackers(4, 0, some), kills)]).toEqual([1, 2, 3, 4]);
    expect([...namedInKills(null, kills)]).toEqual([4]);
  });

  it("lists above the kills who was last seen there, else who did the newest kill", () => {
    const kills = [
      kill(pilot(4, "Lost"), attackers(1, 1, [friend])),
      kill(pilot(5, "Lost too"), attackers(3, 1, [...some.slice(0, 2), friend])),
      kill(pilot(8, "Lost first"), attackers(4, 0, some)),
    ];

    expect(enemiesAbove(sighting, kills)).toMatchObject({ count: 10, friendlyCount: 0 });
    expect(enemiesAbove(null, kills)).toMatchObject({ count: 2, pilots: some.slice(0, 2) });
    expect(enemiesAbove(null, kills.slice(0, 1))).toBeNull();
  });
});
