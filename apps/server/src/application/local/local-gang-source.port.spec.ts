import { describe, expect, expectTypeOf, it } from "vitest";
import type { LocalActiveGang } from "../../domain/local/gang-matcher.service";
import { LOCAL_GANG_SOURCE_TOKEN, type LocalGangSource } from "./local-gang-source.port";

describe("LocalGangSource", () => {
  it("gives the active gangs, and exposes a DI token", () => {
    expectTypeOf<LocalGangSource["fetchActiveGangs"]>().toEqualTypeOf<
      () => Promise<readonly LocalActiveGang[]>
    >();
    expect(typeof LOCAL_GANG_SOURCE_TOKEN).toBe("symbol");
  });
});
