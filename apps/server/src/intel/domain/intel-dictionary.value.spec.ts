import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createIntelDictionary } from "./intel-dictionary.value";

const dictionary = createIntelDictionary(
  [{ id: toSystemId(30000001), name: "AB-123" }],
  [
    { id: 1, names: ["Vexor Navy Issue", "ベクサー海軍仕様", "狂怒者级海军型"] },
    { id: 2, names: ["Loki", undefined, "洛基级"] },
    { id: 3, names: ["Kikimora"] },
  ],
);

describe("createIntelDictionary", () => {
  it("finds a system whatever its case", () => {
    expect(dictionary.systemId("ab-123")).toBe(30000001);
    expect(dictionary.systemId("AB-1")).toBeUndefined();
  });

  it.each([
    ["vexor navy issue", 1],
    ["ベクサー海軍仕様", 1],
    ["洛基级", 2],
    ["洛基", 2],
    ["Lokis", 2],
    ["VNI", 1],
    ["kiki", 3],
  ])("finds the ship %s", (phrase, id) => {
    expect(dictionary.shipTypeId(phrase)).toBe(id);
  });

  it("knows no other word", () => {
    expect(dictionary.shipTypeId("gate")).toBeUndefined();
    expect(dictionary.shipTypeId("cane")).toBeUndefined(); // no Hurricane in this dictionary
  });
});
