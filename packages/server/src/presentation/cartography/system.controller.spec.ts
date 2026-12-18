import { describe, expect, it } from "vitest";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import { SYSTEM_SEARCH_MAX_RESULTS } from "@yomawari/shared/map";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { SearchSystemsUseCase } from "../../application/cartography/search-systems.usecase";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import { SystemController } from "./system.controller";

/** Jita, plus "System 01" … "System 12" to go past the result cap. */
const graph = JumpGraph.build(
  ["Jita", ...Array.from({ length: 12 }, (_, i) => `System ${String(i + 1).padStart(2, "0")}`)].map(
    (name, i) =>
      createSolarSystem({
        id: toSystemId(i + 1),
        name,
        securityStatus: 0.945913,
        regionId: 1,
        constellationId: 1,
        position: { x: 0, y: 0, z: 0 },
        position2D: { x: 0, y: 0 },
      }),
  ),
  [],
);
const controller = new SystemController(new SearchSystemsUseCase(graph));

describe("SystemController.search", () => {
  it("shapes the matches as the API response", () => {
    expect(controller.search({ name: " ji " })).toEqual({
      systemMatches: [{ id: 1, name: "Jita", securityStatus: 0.945913, securityBand: "high" }],
    });
  });

  it(`returns at most ${String(SYSTEM_SEARCH_MAX_RESULTS)} systems`, () => {
    const body = controller.search({ name: "system" });
    if (isApiErrorResponse(body)) throw new Error(body.error.message);

    expect(body.systemMatches).toHaveLength(SYSTEM_SEARCH_MAX_RESULTS);
    expect(body.systemMatches.at(-1)?.name).toBe("System 10");
  });

  it("collapses whitespace inside name", () => {
    const body = controller.search({ name: "system \t 01" });

    expect(isApiErrorResponse(body) ? body : body.systemMatches.map((s) => s.name)).toEqual([
      "System 01",
    ]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(controller.search({ name: "xyz" })).toEqual({ systemMatches: [] });
  });

  it.each([
    ["no name", {}],
    ["an empty name", { name: "" }],
    ["one character", { name: "j" }],
    ["one character among spaces", { name: "  j  " }],
  ])("returns badRequest for %s", (_label, query: Record<string, string>) => {
    const body = controller.search(query);

    expect(isApiErrorResponse(body) && body.error.code).toBe("badRequest");
  });
});
