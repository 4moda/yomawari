import { describe, expect, expectTypeOf, it } from "vitest";
import {
  LOCAL_PILOT_SOURCE_TOKEN,
  type LocalPilotSource,
  type LocalThreat,
  type LocalThreatQuery,
} from "./local-pilot-source.port";

describe("LocalPilotSource", () => {
  it("classifies what it looks up, and exposes a DI token", () => {
    expectTypeOf<LocalPilotSource["assessThreat"]>().toEqualTypeOf<
      (query: LocalThreatQuery) => LocalThreat
    >();
    expect(typeof LOCAL_PILOT_SOURCE_TOKEN).toBe("symbol");
  });
});
