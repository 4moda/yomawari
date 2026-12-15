import { describe, expect, expectTypeOf, it } from "vitest";
import type { LocalActiveGang } from "@yomawari/domain/local/gang-matcher.service";
import { LOCAL_GANG_SOURCE_TOKEN, type LocalGangSource } from "./local-gang-source.port";
import type { LocalViewerAuth } from "./local-pilot-lookup.port";

describe("LocalGangSource", () => {
  it("gives the active gangs as the viewer may see them, and exposes a DI token", () => {
    expectTypeOf<LocalGangSource["fetchActiveGangs"]>().toEqualTypeOf<
      (viewer: LocalViewerAuth | null) => Promise<readonly LocalActiveGang[]>
    >();
    expect(typeof LOCAL_GANG_SOURCE_TOKEN).toBe("symbol");
  });
});
