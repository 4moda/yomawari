import { describe, expect, it } from "vitest";
import { LOCAL_AFFILIATION_SOURCE_TOKEN } from "./local-affiliation-source.port";

describe("LocalAffiliationSource", () => {
  it("exposes a DI token", () => {
    expect(typeof LOCAL_AFFILIATION_SOURCE_TOKEN).toBe("symbol");
  });
});
