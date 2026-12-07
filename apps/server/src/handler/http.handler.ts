import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { apiError } from "@yomawari/shared/api-error";
import type { ApiRoute } from "./api.routes";

export interface HttpHandlerOptions {
  /** The web's origin: the only one a form-like POST may come from (CSRF check, ADR 0010). */
  readonly webOrigin: string;
}

/**
 * The HTTP entry: one Hono route per table entry, each answering with its status and JSON, or a
 * redirect, and setting the route's cookies. Every error body has the ApiErrorResponse shape, also
 * for unknown paths and thrown errors; only the CSRF check answers with Hono's plain 403.
 */
export function createHttpHandler(routes: readonly ApiRoute[], options: HttpHandlerOptions): Hono {
  const app = new Hono();
  // Hono's CSRF check: a POST passes when the browser says it is same-origin, or its Origin is
  // the web's. On localhost every port is the same site, so SameSite=Lax alone is not enough.
  app.use(csrf({ origin: options.webOrigin }));
  for (const route of routes) {
    app.on(route.method, route.path, async (c) => {
      const reply = await route.handle({ query: c.req.query(), cookies: getCookie(c) });
      for (const cookie of reply.cookies ?? []) {
        setCookie(c, cookie.name, cookie.value, {
          httpOnly: true,
          sameSite: "Lax",
          path: cookie.path,
          secure: cookie.secure,
          maxAge: cookie.maxAgeSeconds,
        });
      }
      return reply.status === 302
        ? c.redirect(reply.location, 302)
        : c.json(reply.body, reply.status);
    });
  }
  app.notFound((c) => c.json(apiError("notFound", `No API at ${c.req.method} ${c.req.path}`), 404));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse(); // the CSRF check's 403
    // The details stay in the server log; the client gets no internals.
    console.error(`${c.req.method} ${c.req.path} failed:`, error);
    return c.json(apiError("internal", "Internal server error"), 500);
  });
  return app;
}
