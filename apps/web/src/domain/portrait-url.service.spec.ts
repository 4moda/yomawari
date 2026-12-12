import { describe, expect, it } from "vitest";
import { characterPortraitUrl } from "./portrait-url.service";

describe("characterPortraitUrl", () => {
  it("points at CCP's image server with the character and the size", () => {
    expect(characterPortraitUrl(91000001, 64)).toBe(
      "https://images.evetech.net/characters/91000001/portrait?size=64",
    );
  });
});
