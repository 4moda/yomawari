import { expect, it } from "vitest";
import { parseActivityFile } from "./activity-file.loader";

const jita = { systemId: 30000142, shipJumps: 9, shipKills: 0, podKills: 0, npcKills: 5 };

it("accepts the current format only", () => {
  const file = { formatVersion: 1, systemActivities: [jita] };
  expect(parseActivityFile(file)).toEqual(file);
  expect(() => parseActivityFile({ ...file, formatVersion: 2 })).toThrow();
  expect(() =>
    parseActivityFile({ ...file, systemActivities: [{ ...jita, shipJumps: -1 }] }),
  ).toThrow();
});
