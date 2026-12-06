import { Hono } from "hono";
import { HEALTH_PATH, type HealthResponse } from "@yomawari/shared/health";

/** HTTP entry for the health check. */
export function healthController(): Hono {
  const routes = new Hono();
  routes.get(HEALTH_PATH, (c) => c.json<HealthResponse>({ status: "ok" }));
  return routes;
}
