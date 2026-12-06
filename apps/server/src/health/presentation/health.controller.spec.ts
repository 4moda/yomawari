import { describe, expect, it } from "vitest";
import { HEALTH_PATH, isHealthResponse } from "@yomawari/shared/health";
import { healthController } from "./health.controller";

describe("healthController", () => {
  it("answers GET /api/health with status ok", async () => {
    const response = await healthController().request(HEALTH_PATH);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body: unknown = await response.json();
    expect(isHealthResponse(body)).toBe(true);
  });

  it("does not answer other methods", async () => {
    const response = await healthController().request(HEALTH_PATH, { method: "POST" });

    expect(response.status).toBe(404);
  });
});
