import { describe, expect, it } from "vitest";
import { dotlanSystemUrl, zkillboardSystemUrl } from "./system-links.service";

describe("system links", () => {
  it("goes to zKillboard by id and to Dotlan by name, spaces as underscores", () => {
    expect(zkillboardSystemUrl(30000142)).toBe("https://zkillboard.com/system/30000142/");
    expect(dotlanSystemUrl("New Caldari")).toBe("https://evemaps.dotlan.net/system/New_Caldari");
  });
});
