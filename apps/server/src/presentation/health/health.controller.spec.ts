import { describe, expect, it } from "vitest";
import { isHealthResponse } from "@yomawari/shared/health";
import { HealthController } from "./health.controller";

describe("HealthController", () => {
  it("reports status ok", () => {
    const result = new HealthController().check();

    expect(result).toEqual({ status: "ok" });
    expect(isHealthResponse(result)).toBe(true);
  });
});
