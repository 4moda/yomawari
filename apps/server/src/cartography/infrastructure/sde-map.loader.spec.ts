import { describe, expect, it } from "vitest";
import { InvalidSolarSystemError } from "../domain/solar-system.entity";
import { convertSde, SdeRowError, type SdeTables } from "./sde-map.loader";

/** Parses JSONL text, one row per line, like an SDE table file. */
function jsonl(text: string): unknown[] {
  return text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as unknown);
}

// Shaped like the rows of build 3772124 (ADR 0004), cut down. The values are made up.
const sde = jsonl(`{"key":"sde","buildNumber":3772124,"releaseDate":"2026-12-02T11:06:48Z"}`)[0];

const regions = jsonl(`
{"regionID":10000002,"constellationIDs":[20000020],"name":{"en":"The Forge","ja":"ザ・フォージ"},"nebulaID":11799,"position":{"x":-9.6e16,"y":6.4e16,"z":1.1e17}}
{"regionID":11000031,"constellationIDs":[21000324],"name":{"en":"G-R00031"},"nebulaID":11811,"position":{"x":0,"y":0,"z":0},"wormholeClassID":12}
{"regionID":12000001,"constellationIDs":[22000001],"name":{"en":"ADR01"},"nebulaID":11811,"position":{"x":0,"y":0,"z":0},"wormholeClassID":19}
`);

const constellations = jsonl(`
{"constellationID":20000020,"factionID":500001,"name":{"en":"Kimotoro"},"position":{"x":-1.3e17,"y":6.1e16,"z":1.2e17},"regionID":10000002,"solarSystemIDs":[30000142,30000144]}
{"constellationID":21000324,"name":{"en":"G-C00324"},"position":{"x":0,"y":0,"z":0},"regionID":11000031,"solarSystemIDs":[31000005]}
{"constellationID":22000001,"name":{"en":"ADC01"},"position":{"x":0,"y":0,"z":0},"regionID":12000001,"solarSystemIDs":[32000001]}
`);

const solarSystems = jsonl(`
{"solarSystemID":30000144,"constellationID":20000020,"hub":true,"name":{"en":"Perimeter","ja":"ペリメター"},"planetIDs":[40009119],"position":{"x":-1.3e17,"y":6.0e16,"z":1.2e17},"position2D":{"x":-2.1e17,"y":-5.2e16},"radius":1e12,"regionID":10000002,"securityClass":"B","securityStatus":0.954,"starID":40009118,"stargateIDs":[50000803]}
{"solarSystemID":30000142,"constellationID":20000020,"hub":true,"name":{"en":"Jita","ja":"ジタ"},"planetIDs":[40009077],"position":{"x":-1.29e17,"y":6.07e16,"z":1.17e17},"position2D":{"x":-2.0e17,"y":-5.1e16},"radius":1e12,"regionID":10000002,"securityClass":"B","securityStatus":0.946,"starID":40009076,"stargateIDs":[50001248]}
{"solarSystemID":31000005,"constellationID":21000324,"name":{"en":"Thera"},"planetIDs":[],"position":{"x":-1.5e18,"y":1.0e17,"z":2.0e16},"radius":1e12,"regionID":11000031,"securityStatus":-0.99,"starID":40350001,"stargateIDs":[],"wormholeClassID":12}
{"solarSystemID":32000001,"constellationID":22000001,"name":{"en":"AD001"},"planetIDs":[],"position":{"x":0,"y":0,"z":0},"radius":1e12,"regionID":12000001,"securityStatus":-0.99,"stargateIDs":[]}
`);

const stargates = jsonl(`
{"stargateID":50001248,"destination":{"solarSystemID":30000144,"stargateID":50000803},"position":{"x":1,"y":2,"z":3},"solarSystemID":30000142,"typeID":29624}
{"stargateID":50000803,"destination":{"solarSystemID":30000142,"stargateID":50001248},"position":{"x":4,"y":5,"z":6},"solarSystemID":30000144,"typeID":29624}
`);

const tables: SdeTables = { sde, solarSystems, stargates, regions, constellations };

/** The tables with the first row of one table changed (or a row added at the end). */
function withRow(table: "solarSystems" | "stargates", row: string, replace = true): SdeTables {
  const rows = tables[table];
  const changed = jsonl(row);
  return { ...tables, [table]: replace ? [...changed, ...rows.slice(1)] : [...rows, ...changed] };
}

describe("convertSde", () => {
  it("keeps the map fields, sorts the systems and lists each gate once", () => {
    expect(convertSde(tables)).toEqual({
      sde: { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
      systems: [
        {
          id: 30000142,
          name: "Jita",
          securityStatus: 0.946,
          regionId: 10000002,
          constellationId: 20000020,
          position: { x: -1.29e17, y: 6.07e16, z: 1.17e17 },
          position2D: { x: -2.0e17, y: -5.1e16 },
        },
        expect.objectContaining({ id: 30000144, name: "Perimeter" }),
        // J-space has no position2D in the SDE; AD001 (32000001) is left out.
        expect.objectContaining({ id: 31000005, name: "Thera", position2D: null }),
      ],
      stargates: [[30000142, 30000144]],
    });
  });

  it.each([
    [
      `{"solarSystemID":"30000144"}`,
      /mapSolarSystems line 1 has solarSystemID "30000144", not a positive integer/,
    ],
    [
      `{"solarSystemID":1.5}`,
      /mapSolarSystems line 1 has solarSystemID 1.5, not a positive integer/,
    ],
    [`[30000144]`, /mapSolarSystems line 1 is not an object/],
  ])("names the line when the row has no good id: %s", (row, message) => {
    expect(() => convertSde(withRow("solarSystems", row))).toThrow(message);
  });

  /** Perimeter's row with one change, as JSONL text. */
  function perimeter(change: (row: Record<string, unknown>) => void): string {
    const row = structuredClone(solarSystems[0]) as Record<string, unknown>;
    change(row);
    return JSON.stringify(row).replace('"NOT_FINITE"', "1e999"); // JSON.parse reads 1e999 as Infinity
  }

  it.each([
    [perimeter((r) => (r.regionID = 0)), "has regionID 0, not a positive integer"],
    [
      perimeter((r) => (r.securityStatus = "NOT_FINITE")),
      "has securityStatus Infinity, not a finite number",
    ],
    [
      perimeter((r) => (r.position = { x: 1, y: null, z: 3 })),
      "has position.y null, not a finite number",
    ],
    [perimeter((r) => (r.name = { ja: "ペリメター" })), "has name.en missing, not a text"],
    [perimeter((r) => (r.regionID = 10000043)), "has region 10000043, not in mapRegions"],
    [
      perimeter((r) => (r.constellationID = 21000324)),
      "has constellation 21000324, not in region 10000002",
    ],
    [perimeter((r) => delete r.position2D), "has no position2D outside J-space"],
  ])("names the system of a bad row: %s", (row, problem) => {
    expect(() => convertSde(withRow("solarSystems", row))).toThrow(
      new SdeRowError(`mapSolarSystems solarSystemID 30000144 ${problem}`),
    );
  });

  it("rejects a system given twice", () => {
    const tablesWithTwin = withRow("solarSystems", JSON.stringify(solarSystems[1]), false);

    expect(() => convertSde(tablesWithTwin)).toThrow(
      "solarSystemID 30000142 is given more than once",
    );
  });

  it.each([
    [30000001, "joins system 30000001, which is not on the map"],
    [32000001, "joins system 32000001, which is not on the map"], // left out as special space
    [30000142, "leads from system 30000142 to itself"],
  ])("names the stargate that leads to %s", (destination, problem) => {
    const row = `{"stargateID":50000001,"destination":{"solarSystemID":${String(destination)},"stargateID":50000002},"solarSystemID":30000142}`;

    expect(() => convertSde(withRow("stargates", row))).toThrow(
      new SdeRowError(`mapStargates stargateID 50000001 ${problem}`),
    );
  });

  it("rejects a bad _sde row", () => {
    expect(() => convertSde({ ...tables, sde: { buildNumber: 3772124 } })).toThrow(
      new SdeRowError(`_sde has releaseDate missing, not a text`),
    );
  });

  it("checks the domain rules on the result", () => {
    const tooSecure = perimeter((r) => (r.securityStatus = 1.5));

    expect(() => convertSde(withRow("solarSystems", tooSecure))).toThrow(InvalidSolarSystemError);
  });
});
