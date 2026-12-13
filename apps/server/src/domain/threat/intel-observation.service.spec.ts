import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { observationOfIntel, type GangIntel } from "./intel-observation.service";

const AT = new Date("2026-12-12T00:00:00Z");
const pilot = (characterId: number, corporationId: number | null = 98_000_001) => ({
  characterId: toCharacterId(characterId),
  corporationId,
  allianceId: null,
  oneWordName: false,
});
const oneWord = (characterId: number) => ({ ...pilot(characterId), oneWordName: true });
const intel = (part: Partial<GangIntel>): GangIntel => ({
  systemId: toSystemId(30000142),
  observedAt: AT,
  pilots: [pilot(1)],
  shipTypeIds: [100],
  count: null,
  ...part,
});
const roleOf = () => "interdictor";
const nobody = () => false;

describe("observationOfIntel", () => {
  it("takes the named pilots as seen together", () => {
    const seen = observationOfIntel(
      intel({ pilots: [pilot(1), pilot(2)], shipTypeIds: [], count: 8 }),
      roleOf,
      nobody,
      nobody,
    );

    expect(seen).toEqual({
      systemId: 30000142,
      observedAt: AT,
      source: "intel",
      memberIds: [1, 2],
      capabilities: [],
    });
  });

  it("leaves out friends and pilots whose corporation is not known", () => {
    const seen = observationOfIntel(
      intel({ pilots: [pilot(1), pilot(2), pilot(3, null)] }),
      roleOf,
      ({ characterId }) => characterId === 2,
      nobody,
    );

    expect(seen.memberIds).toEqual([1]);
  });

  it("takes a one-word name only of somebody already in a gang by killmails", () => {
    const seen = observationOfIntel(
      intel({ pilots: [oneWord(1), oneWord(2), pilot(3)] }),
      roleOf,
      nobody,
      (characterId) => characterId === 2,
    );

    expect(seen.memberIds).toEqual([2, 3]);
  });

  it("gives a ship to a pilot only when the report has one of each and no number", () => {
    const capabilitiesOf = (part: Partial<GangIntel>) =>
      observationOfIntel(intel(part), roleOf, ({ characterId }) => characterId === 2, nobody)
        .capabilities;

    expect(capabilitiesOf({})).toEqual(["interdictor"]);
    expect(capabilitiesOf({ count: 3 })).toEqual([]);
    expect(capabilitiesOf({ shipTypeIds: [100, 200] })).toEqual([]);
    expect(capabilitiesOf({ pilots: [pilot(1), pilot(3)] })).toEqual([]);
    // With a friend named too, whose ship it is cannot be told.
    expect(capabilitiesOf({ pilots: [pilot(1), pilot(2)] })).toEqual([]);
  });
});
