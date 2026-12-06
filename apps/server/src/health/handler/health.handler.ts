import { Hono } from "hono";
import { HEALTH_PATH } from "@yomawari/shared/health";
import type { HealthController } from "../presentation/health.controller";

/** Hono route for the health check: HTTP in, controller call, JSON out. */
export function healthHandler(controller: HealthController): Hono {
  const routes = new Hono();
  routes.get(HEALTH_PATH, (c) => c.json(controller.check()));
  return routes;
}
