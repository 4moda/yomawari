import { Hono } from "hono";
import { healthController } from "./health/presentation/health.controller";

/** Builds the HTTP app and wires every controller to its dependencies. */
export function createApp(): Hono {
  const app = new Hono();
  app.route("/", healthController());
  return app;
}
