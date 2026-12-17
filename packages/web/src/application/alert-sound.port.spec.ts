import { describe, expectTypeOf, it } from "vitest";
import type { AlertSound, AlertStrength } from "./alert-sound.port";

describe("AlertSound", () => {
  it("plays one of the two strengths", () => {
    expectTypeOf<Parameters<AlertSound["play"]>[0]>().toEqualTypeOf<AlertStrength>();
  });
});
