import { describe, expect, it } from "vitest";
import { searchSystems } from "./system-search.service";

function system(id: number, name: string) {
  return { id, name, securityStatus: 0.5, securityBand: "high" as const };
}

const systems = [
  system(1, "Jita"),
  system(2, "Perimeter"),
  system(3, "Ajita"),
  system(4, "Jinizu"),
  system(6, "JITA-B"),
  system(8, "New Caldari"),
  system(7, "jita-a"),
];
const names = (text: string, from = systems) => searchSystems(from, text)?.map((s) => s.name);

describe("searchSystems", () => {
  it("puts names that start with the text first, then names that contain it", () => {
    expect(names("ji")).toEqual(["Jinizu", "Jita", "jita-a", "JITA-B", "Ajita"]);
  });

  it("ignores case, spaces around the text and runs of spaces in it", () => {
    expect(names("  pERi ")).toEqual(["Perimeter"]);
    expect(names("new  \t caldari")).toEqual(["New Caldari"]);
  });

  it("sorts names that differ only in case as written, then by id", () => {
    const tied = [system(4, "ab"), system(1, "ab"), system(2, "AB"), system(3, "Ab")];
    expect(searchSystems(tied, "ab")?.map((s) => s.id)).toEqual([2, 3, 1, 4]);
  });

  it("gives at most 10 systems, the names that start with the text first", () => {
    const many = Array.from({ length: 12 }, (_, i) => system(i, `A Zed ${String(i)}`));
    const found = names("zed", [...many, system(99, "Zed")]);
    expect(found).toHaveLength(10);
    expect(found?.[0]).toBe("Zed");
  });

  it("finds nothing for an unknown name, and does not search below 2 characters", () => {
    expect(names("xyz")).toEqual([]);
    expect(names(" j ")).toBeUndefined();
  });
});
