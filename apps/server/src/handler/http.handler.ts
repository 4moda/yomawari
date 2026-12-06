import { Hono } from "hono";
import type { ApiRoute } from "./api.routes";

/** The HTTP entry: one Hono route per table entry, each answering with its status and JSON. */
export function createHttpHandler(routes: readonly ApiRoute[]): Hono {
  const app = new Hono();
  for (const route of routes) {
    app.on(route.method, route.path, (c) => {
      const { status, body } = route.handle({ query: c.req.query() });
      return c.json(body, status);
    });
  }
  return app;
}
