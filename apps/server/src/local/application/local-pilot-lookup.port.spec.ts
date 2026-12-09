import { describe, expect, expectTypeOf, it } from "vitest";
import {
  LOCAL_PILOT_LOOKUP_TOKEN,
  type LocalPilotLookup,
  type LocalPilotLookupResult,
  type LocalViewerAuth,
} from "./local-pilot-lookup.port";

describe("LocalPilotLookup", () => {
  it("looks up assessed pilots asynchronously and exposes a DI token", () => {
    expectTypeOf<LocalPilotLookup["lookupPilots"]>().toEqualTypeOf<
      (
        names: readonly string[],
        auth: LocalViewerAuth | null,
        now: Date,
      ) => Promise<LocalPilotLookupResult>
    >();
    expect(typeof LOCAL_PILOT_LOOKUP_TOKEN).toBe("symbol");
  });
});
