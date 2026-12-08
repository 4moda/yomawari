import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { ownerIdForCharacter, toOwnerId } from "./owner-id.value";

describe("ownerIdForCharacter", () => {
  it("formats the character id with the character: prefix", () => {
    expect(ownerIdForCharacter(toCharacterId(90000001))).toBe("character:90000001");
  });
});

describe("toOwnerId", () => {
  it("accepts character and future account owner keys", () => {
    expect(toOwnerId("character:90000001")).toBe("character:90000001");
    expect(toOwnerId("account:user-123")).toBe("account:user-123");
  });

  it.each([
    ["empty string", ""],
    ["missing prefix", "90000001"],
    ["empty prefix", ":90000001"],
    ["uppercase prefix", "Character:90000001"],
    ["empty id", "character:"],
    ["whitespace", "character:90000001 "],
    ["control character", "character:90000001\u0000"],
  ])("rejects %s", (_, raw) => {
    expect(() => toOwnerId(raw)).toThrow(RangeError);
  });
});
