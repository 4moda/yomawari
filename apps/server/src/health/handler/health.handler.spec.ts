import { describe, expect, it, vi } from "vitest";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { HealthController } from "../presentation/health.controller";
import { healthHandler } from "./health.handler";

describe("healthHandler", () => {
  it("answers GET /api/health with the controller result as JSON", async () => {
    const controller = new HealthController();
    const check = vi.spyOn(controller, "check");

    const response = await healthHandler(controller).request(HEALTH_PATH);

    expect(check).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("does not answer other methods", async () => {
    const response = await healthHandler(new HealthController()).request(HEALTH_PATH, {
      method: "POST",
    });

    expect(response.status).toBe(404);
  });
});
