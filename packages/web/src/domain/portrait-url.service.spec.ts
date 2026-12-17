import { describe, expect, it } from "vitest";
import {
  shipImageUrl,
  allianceLogoUrl,
  characterPortraitUrl,
  corporationLogoUrl,
} from "./portrait-url.service";

describe("characterPortraitUrl", () => {
  it("points at CCP's image server with the character and the size", () => {
    expect(characterPortraitUrl(91000001, 64)).toBe(
      "https://images.evetech.net/characters/91000001/portrait?size=64",
    );
  });
});

describe("logo URLs", () => {
  it("point at the alliance's and the corporation's logo", () => {
    expect(allianceLogoUrl(99000001, 32)).toBe(
      "https://images.evetech.net/alliances/99000001/logo?size=32",
    );
    expect(corporationLogoUrl(98000001, 32)).toBe(
      "https://images.evetech.net/corporations/98000001/logo?size=32",
    );
  });
});

describe("shipImageUrl", () => {
  it("points at the type's render", () => {
    expect(shipImageUrl(587, 32)).toBe("https://images.evetech.net/types/587/render?size=32");
  });
});
