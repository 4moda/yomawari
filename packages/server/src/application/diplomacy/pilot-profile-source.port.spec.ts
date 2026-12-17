import { expect, it } from "vitest";
import { PILOT_PROFILE_SOURCE_TOKEN } from "./pilot-profile-source.port";

it("provides a token for the pilot profile source", () => {
  expect(typeof PILOT_PROFILE_SOURCE_TOKEN).toBe("symbol");
});
