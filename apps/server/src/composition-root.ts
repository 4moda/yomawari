import type { Hono } from "hono";
import { createApiRoutes } from "./handler/api.routes";
import { createHttpHandler } from "./handler/http.handler";
import { HealthController } from "./health/presentation/health.controller";

/** Builds the HTTP app: creates the controllers, the routing table and the handler. */
export function createApp(): Hono {
  const routes = createApiRoutes({ health: new HealthController() });
  return createHttpHandler(routes);
}
