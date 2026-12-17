import { describe, expect, it } from "vitest";
import { TICKER_SOURCE_TOKEN } from "./ticker-source.port";

describe("TickerSource", () => {
  it("exposes a DI token", () => {
    expect(typeof TICKER_SOURCE_TOKEN).toBe("symbol");
  });
});
