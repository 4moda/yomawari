import { expectTypeOf, it } from "vitest";
import type { StaticDataStore } from "./static-data-store.port";

it("tells a missing file from its text", () => {
  expectTypeOf<ReturnType<StaticDataStore["current"]>>().toEqualTypeOf<Promise<string | null>>();
});
