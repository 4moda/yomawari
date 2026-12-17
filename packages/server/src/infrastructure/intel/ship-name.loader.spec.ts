import { describe, expect, it } from "vitest";
import { convertShipNames, ShipRowError, type ShipTables } from "./ship-name.loader";

const sde = { buildNumber: 3820848, releaseDate: "2026-12-11T11:07:25Z" };
const type = (typeID: number, groupID: number, name: object, published = true) => ({
  typeID,
  groupID,
  name,
  published,
});
const tables: ShipTables = {
  sde,
  groups: [
    { groupID: 0, categoryID: 0 },
    { groupID: 25, categoryID: 6 },
    { groupID: 53, categoryID: 7 },
  ],
  types: [
    type(587, 25, { en: "Rifter", ja: "リフター", zh: "裂谷级", de: "Rifter" }),
    type(583, 25, { en: "Condor", ja: "" }),
    type(1, 25, { en: "Unreleased" }, false),
    type(484, 53, { en: "125mm Gatling AutoCannon I" }),
    type(0, 0, { en: "" }, false), // names are checked for ships only
  ],
};

describe("convertShipNames", () => {
  it("keeps the published ships with their en, ja and zh names, sorted by id", () => {
    expect(convertShipNames(tables)).toEqual({
      formatVersion: 1,
      sde,
      ships: [
        { id: 583, groupId: 25, names: { en: "Condor" } },
        { id: 587, groupId: 25, names: { en: "Rifter", ja: "リフター", zh: "裂谷级" } },
      ],
    });
  });

  it("names a bad ship row", () => {
    const types = [type(587, 25, { ja: "リフター" })];

    expect(() => convertShipNames({ ...tables, types })).toThrow(/^types typeID 587 is invalid/);
  });

  it("names a bad group row", () => {
    expect(() => convertShipNames({ ...tables, groups: [{ groupID: 25 }] })).toThrow(
      /^groups line 1 is invalid/,
    );
  });

  it("fails when there are no ships", () => {
    expect(() => convertShipNames({ ...tables, types: [] })).toThrow(
      new ShipRowError("types has no published ships"),
    );
  });
});
