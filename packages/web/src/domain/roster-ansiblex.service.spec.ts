import { describe, expect, it } from "vitest";
import { rosterAnsiblex } from "./roster-ansiblex.service";

const bridge = { from: 10, to: 20 };
const a = {
  characterId: 1,
  characterName: "Alpha",
  systemId: 10,
  ansiblex: { lastVerifiedSyncAtMs: 100, bridges: [bridge] },
};
const b = {
  characterId: 2,
  characterName: "Bravo",
  systemId: 20,
  ansiblex: { lastVerifiedSyncAtMs: 200, bridges: [] },
};
const c = { characterId: 3, characterName: null, systemId: 20 };

describe("visible roster Ansiblex", () => {
  it("only warns for mixed verified results; an unverified member remains unknown", () => {
    expect(rosterAnsiblex([a, b, c])).toEqual({
      bridges: [[10, 20]],
      warnings: [
        {
          ...bridge,
          observations: [
            { characterId: 1, characterName: "Alpha", status: "detected", atMs: 100 },
            { characterId: 2, characterName: "Bravo", status: "notDetected", atMs: 200 },
            { characterId: 3, characterName: null, status: "unknown" },
          ],
        },
      ],
    });
    expect(rosterAnsiblex([a, c])).toEqual({ bridges: [[10, 20]], warnings: [] });
  });

  it("deduplicates a bridge detected by all and does not infer geometry from empty evidence", () => {
    expect(rosterAnsiblex([a, { ...b, ansiblex: a.ansiblex }])).toEqual({
      bridges: [[10, 20]],
      warnings: [],
    });
    expect(rosterAnsiblex([b, c])).toEqual({ bridges: [], warnings: [] });
    expect(rosterAnsiblex([])).toEqual({ bridges: [], warnings: [] });
  });
});
