import { describe, expect, it } from "vitest";
import { isHealthResponse } from "@yomawari/shared/health";
import { HealthController } from "./health.controller";

describe("HealthController", () => {
  it("reports status ok and version", () => {
    const result = new HealthController().check();

    expect(result).toEqual({ status: "ok", version: "dev" });
    expect(isHealthResponse(result)).toBe(true);
    expect(new HealthController("1.2.3").check()).toEqual({ status: "ok", version: "1.2.3" });
  });
});
