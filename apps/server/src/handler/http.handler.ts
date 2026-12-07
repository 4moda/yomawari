import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { apiError } from "@yomawari/shared/api-error";
import type { ApiRoute } from "./api.routes";

export interface HttpHandlerOptions {
  /** The web's origin: the only one a POST may come from (ADR 0010). */
  readonly webOrigin: string;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * The HTTP entry: one Hono route per table entry, each answering with its status and JSON, or a
 * redirect, and setting the route's cookies. Every error body has the ApiErrorResponse shape, also
 * for unknown paths, refused cross-site requests and thrown errors.
 */
export function createHttpHandler(routes: readonly ApiRoute[], options: HttpHandlerOptions): Hono {
  const app = new Hono();
  // Cross-site request forgery: a request that can change something (any method but GET, HEAD,
  // OPTIONS; any content type) is refused when the browser says it comes from another origin.
  // On localhost every port is the same site, so SameSite=Lax alone is not enough. Browsers send
  // Origin on such requests; a client without one (curl) is no browser, so no forgery.
  // Never add CORS: it would let other origins read the answers.
  app.use(async (c, next) => {
    const origin = c.req.header("origin");
    const crossSite =
      (origin !== undefined && origin !== options.webOrigin) ||
      c.req.header("sec-fetch-site") === "cross-site";
    if (!SAFE_METHODS.has(c.req.method) && crossSite) {
      return c.json(apiError("forbidden", "Requests from other origins are refused"), 403);
    }
    return next();
  });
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
      // Answers about the user (the session) must not be kept by the browser or a proxy.
      if (reply.noStore === true) c.header("Cache-Control", "no-store");
      return reply.status === 302
        ? c.redirect(reply.location, 302)
        : c.json(reply.body, reply.status);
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
