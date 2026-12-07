import type { UniverseFile } from "@yomawari/shared/universe";
import { describe, expectTypeOf, it } from "vitest";
import type { UniverseSource } from "./universe-source.port";

describe("UniverseSource", () => {
  it("loads the whole universe file", () => {
    expectTypeOf<ReturnType<UniverseSource["load"]>>().toEqualTypeOf<Promise<UniverseFile>>();
  });
});
