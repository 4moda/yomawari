import { describe, expect, it } from "vitest";
import { deleteExpired, ESI_TIMEOUT_MS, ESI_USER_AGENT } from "./esi-defaults.client";

describe("ESI request defaults", () => {
  it("defines the shared User-Agent and 10-second per-request timeout", () => {
    expect(ESI_USER_AGENT).toBe("yomawari");
    expect(ESI_TIMEOUT_MS).toBe(10_000);
  });
});

describe("deleteExpired", () => {
  it("drops entries at or past their expiry and keeps the others", () => {
    const cache = new Map([
      ["past", { expiresAtMs: 99 }],
      ["now", { expiresAtMs: 100 }],
      ["fresh", { expiresAtMs: 101 }],
    ]);
    deleteExpired(cache, 100);
    expect([...cache.keys()]).toEqual(["fresh"]);
  });
});
