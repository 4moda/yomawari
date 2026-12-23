import { expect, it } from "vitest";
import { parseSovereigntyFile } from "./sovereignty-file.loader";

const held = { systemId: 30004759, allianceId: 99000001, corporationId: 98000001, factionId: null };

it("reads the holders", () => {
  expect(parseSovereigntyFile({ formatVersion: 1, sovereignties: [held] })).toEqual([held]);
});

it.each([
  ["another version", { formatVersion: 2, sovereignties: [held] }],
  ["no version", { sovereignties: [held] }],
  ["no system", { formatVersion: 1, sovereignties: [] }],
  ["a system given twice", { formatVersion: 1, sovereignties: [held, held] }],
  ["a bad owner", { formatVersion: 1, sovereignties: [{ ...held, allianceId: 0 }] }],
])("refuses %s", (_name, json) => {
  expect(() => parseSovereigntyFile(json)).toThrow();
});
