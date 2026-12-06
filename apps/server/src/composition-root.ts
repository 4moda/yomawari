import { Hono } from "hono";
import { healthHandler } from "./health/handler/health.handler";
import { HealthController } from "./health/presentation/health.controller";

/** Builds the HTTP app: creates each controller and mounts its handler. */
export function createApp(): Hono {
  const app = new Hono();
  app.route("/", healthHandler(new HealthController()));
  return app;
}
