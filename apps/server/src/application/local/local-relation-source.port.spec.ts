import { describe, expect, expectTypeOf, it } from "vitest";
import type { LocalViewerAuth } from "./local-pilot-lookup.port";
import {
  LOCAL_RELATION_SOURCE_TOKEN,
  type LocalRelationSource,
  type LocalViewerRelations,
} from "./local-relation-source.port";

describe("LocalRelationSource", () => {
  it("answers for a viewer or for nobody, and exposes a DI token", () => {
    expectTypeOf<LocalRelationSource["relationsOf"]>().toEqualTypeOf<
      (viewer: LocalViewerAuth | null) => Promise<LocalViewerRelations>
    >();
    expect(typeof LOCAL_RELATION_SOURCE_TOKEN).toBe("symbol");
  });
});
