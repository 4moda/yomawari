import { describe, expect, it } from "vitest";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import { SearchSystemsUseCase } from "./search-systems.usecase";

function system(id: number, name: string, securityStatus = 0.5) {
  return createSolarSystem({
    id: toSystemId(id),
    name,
    securityStatus,
    regionId: 1,
    constellationId: 1,
    position: { x: 0, y: 0, z: 0 },
    position2D: id >= 31000000 ? null : { x: 0, y: 0 },
  });
}

const useCase = new SearchSystemsUseCase(
  JumpGraph.build(
    [
      system(1, "Jita", 0.945913),
      system(2, "Perimeter"),
      system(3, "Ajita", 0.3),
      system(4, "Jinizu"),
      system(5, "Maila", -0.2),
      system(6, "JITA-B"),
      system(8, "New Caldari"),
      system(7, "jita-a"),
      system(31000005, "Thera", -0.99),
    ],
    [],
  ),
);

function names(text: string, limit = 10) {
  return useCase.execute({ text, limit }).map((s) => s.name);
}

describe("SearchSystemsUseCase", () => {
  it("puts names that start with the text first, then names that contain it", () => {
    expect(names("ji")).toEqual(["Jinizu", "Jita", "jita-a", "JITA-B", "Ajita"]);
  });

  it("matches without regard to case and ignores spaces around the text", () => {
    expect(names("  pERi ")).toEqual(["Perimeter"]);
  });

  it("reads a run of whitespace inside the text as one space", () => {
    expect(names("new  \t caldari")).toEqual(["New Caldari"]);
  });

  it("sorts equal names without regard to case by the name as written", () => {
    const tied = new SearchSystemsUseCase(
      JumpGraph.build([system(1, "ab"), system(2, "AB"), system(3, "Ab")], []),
    );

    expect(tied.execute({ text: "ab", limit: 10 }).map((s) => s.name)).toEqual(["AB", "Ab", "ab"]);
  });

  it("gives the id, name, security status and band of each match", () => {
    expect(useCase.execute({ text: "the", limit: 10 })).toEqual([
      { id: 31000005, name: "Thera", securityStatus: -0.99, securityBand: "wormhole" },
    ]);
    expect(useCase.execute({ text: "maila", limit: 10 })).toEqual([
      { id: 5, name: "Maila", securityStatus: -0.2, securityBand: "null" },
    ]);
  });

  it("returns at most `limit` systems, prefix matches first", () => {
    expect(names("ji", 2)).toEqual(["Jinizu", "Jita"]);
  });

  it("returns nothing when no name matches", () => {
    expect(names("xyz")).toEqual([]);
  });

  it.each([
    ["an empty text", "", 10],
    ["a text of spaces", "   ", 10],
    ["limit 0", "ji", 0],
    ["a fractional limit", "ji", 1.5],
  ])("throws RangeError for %s", (_label, text, limit) => {
    expect(() => useCase.execute({ text, limit })).toThrow(RangeError);
  });
});
