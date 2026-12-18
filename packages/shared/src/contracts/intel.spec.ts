import { describe, expect, it } from "vitest";
import { INTEL_MINUTES_PARAM, INTEL_REPORTS_PATH } from "./intel";

describe("intel API", () => {
  it("has its path and query parameter", () => {
    expect(INTEL_REPORTS_PATH).toBe("/api/intel/reports");
    expect(INTEL_MINUTES_PARAM).toBe("minutes");
  });
});
