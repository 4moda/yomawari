import { Hono } from "hono";
import { apiError } from "@yomawari/shared/api-error";
import type { ApiRoute } from "./api.routes";

/**
 * The HTTP entry: one Hono route per table entry, each answering with its status and JSON.
 * Every error body has the ApiErrorResponse shape, also for unknown paths and thrown errors.
 */
export function createHttpHandler(routes: readonly ApiRoute[]): Hono {
  const app = new Hono();
  for (const route of routes) {
    app.on(route.method, route.path, async (c) => {
      const { status, body } = await route.handle({ query: c.req.query() });
      return c.json(body, status);
    });
  }
  app.notFound((c) => c.json(apiError("notFound", `No API at ${c.req.method} ${c.req.path}`), 404));
  app.onError((error, c) => {
    // The details stay in the server log; the client gets no internals.
    console.error(`${c.req.method} ${c.req.path} failed:`, error);
    return c.json(apiError("internal", "Internal server error"), 500);
  });
  return app;
}
