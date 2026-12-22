import { describe, expect, it } from "vitest";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "./esi-defaults.client";

describe("ESI request defaults", () => {
  it("defines the shared User-Agent and 10-second per-request timeout", () => {
    expect(ESI_USER_AGENT).toBe("yomawari");
    expect(ESI_TIMEOUT_MS).toBe(10_000);
  });
});
