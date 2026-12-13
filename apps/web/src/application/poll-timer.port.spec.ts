import { describe, expectTypeOf, it } from "vitest";
import type { PollTimer } from "./poll-timer.port";

describe("PollTimer", () => {
  it("is stopped by what start returns", () => {
    expectTypeOf<ReturnType<PollTimer["start"]>>().toEqualTypeOf<() => void>();
  });
});
