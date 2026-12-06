import { describe, expect, it } from "vitest";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { HealthController } from "../health/presentation/health.controller";
import { createApiRoutes } from "./api.routes";

describe("createApiRoutes", () => {
  const routes = createApiRoutes({ health: new HealthController() });

  it("routes GET /api/health to the health controller", () => {
    const route = routes.find((r) => r.method === "GET" && r.path === HEALTH_PATH);

    expect(route?.handle()).toEqual({ status: "ok" });
  });

  it("has no duplicate method and path pairs", () => {
    const keys = routes.map((r) => `${r.method} ${r.path}`);

    expect(new Set(keys).size).toBe(keys.length);
  });
});
