import { createServer } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { routePath } from "hono/route";
import { apiError } from "@yomawari/shared/api-error";
import type { ApiReply, ApiRoute } from "./api.routes";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { KillmailFilesController } from "../presentation/activity/killmail-files.controller";
import type { AuthController } from "../presentation/identity/auth.controller";
import { createKillmailFileRoutes } from "./killmail-files.routes";

/** Creates the Node HTTP server before any listeners are exposed. */
export function createNodeHttpServer(app: Hono, hostname: string) {
  const listen = getRequestListener(app.fetch, { hostname });
  return createServer((request, response) => {
    void listen(request, response);
  });
}

/** Mount the authenticated file endpoints on the same server as the API. */
export function mountKillmailFiles(
  app: Hono,
  files: KillmailFilesController,
  auth: Pick<AuthController, "authenticate">,
  secureCookies: boolean,
): void {
  for (const route of createKillmailFileRoutes(files)) {
    app.get(route.path, async (c) => {
      const name = `${secureCookies ? "__Host-" : ""}yomawari_session`;
      const session = await auth.authenticate({ login: undefined, session: getCookie(c, name) });
      if (session.characterId === null) {
        if (session.clearSession) {
          setCookie(c, name, "", {
            httpOnly: true,
            sameSite: "Lax",
            path: "/",
            secure: secureCookies,
            maxAge: 0,
          });
        }
        c.header("Cache-Control", "no-store");
        return c.json(apiError("unauthorized", "Login required"), 401);
      }
      const file = route.read(c.req.param());
      if (file === null) return c.json(apiError("notFound", "File not found"), 404);
      const json = JSON.stringify(file);
      c.header("Cache-Control", route.cache);
      if (route.cache !== "no-cache, no-store") {
        const etag = `"${createHash("sha256").update(json).digest("hex")}"`;
        c.header("ETag", etag);
        if (
          c.req
            .header("if-none-match")
            ?.split(",")
            .some((tag) => tag.trim().replace(/^W\//, "") === etag || tag.trim() === "*")
        ) {
          return c.body(null, 304);
        }
      }
      c.header("Content-Type", "application/json");
      c.header("Content-Encoding", "gzip");
      return c.body(new Uint8Array(gzipSync(json)));
    });
  }
}

export interface HttpHandlerOptions {
  /** The web's origin: the only one an unsafe method (POST, PUT, …) may come from (ADR 0010). */
  readonly webOrigin: string;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ALLOWED_LOG_METHODS = new Set(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
/** Maximum JSON request body accepted (64 KiB), unless a route says otherwise. */
const MAX_BODY_BYTES = 64 * 1024;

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
      const request = {
        params: c.req.param(),
        query: c.req.query(),
        queries: c.req.queries(),
        cookies: getCookie(c),
      };
      const refusal = await route.refuse?.(request);
      if (refusal != null) {
        await discardBody(c.req.raw, route.maxBodyBytes ?? MAX_BODY_BYTES);
        return send(c, refusal);
      }
      let body: unknown;
      if (!SAFE_METHODS.has(route.method)) {
        const parsed = await readJsonBody(c.req.raw, route.maxBodyBytes ?? MAX_BODY_BYTES);
        if (!parsed.ok) return c.json(apiError("badRequest", parsed.message), 400);
        body = parsed.value;
      }
      return send(c, await route.handle({ ...request, body }));
    });
  }
  app.notFound((c) => c.json(apiError("notFound", `No API at ${c.req.method} ${c.req.path}`), 404));
  app.onError((_error, c) => {
    // Log only fixed diagnostic metadata (allowlisted method and registered route pattern);
    // never log raw error objects/messages, query strings, cookies, or untrusted path values.
    const method = ALLOWED_LOG_METHODS.has(c.req.method) ? c.req.method : "UNKNOWN";
    console.error(
      `HTTP request failed (event=http_unhandled_error, method=${method}, route=${routePath(c)})`,
    );
    return c.json(apiError("internal", "Internal server error"), 500);
  });
  return app;
}

function send(c: Context, reply: ApiReply): Response {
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
  else if (reply.privateCache === true) c.header("Cache-Control", "private, max-age=300");
  if (reply.status === 302) return c.redirect(reply.location, 302);
  if (reply.status === 204) return c.body(null, 204);
  return c.json(reply.body, reply.status);
}

/**
 * Reads a refused request's body and throws it away, up to maxBytes. Answering and closing while
 * a proxy (Vite's) still writes the body makes the proxy report a reset instead of the answer.
 */
async function discardBody(request: Request, maxBytes: number): Promise<void> {
  if (request.body === null) return;
  let total = 0;
  // Leaving the loop early cancels the stream.
  for await (const chunk of request.body as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > maxBytes) break;
  }
}

type ParsedBody =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string };

/** Reads and parses a JSON body up to maxBytes; an empty body becomes undefined. */
async function readJsonBody(request: Request, maxBytes: number): Promise<ParsedBody> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > maxBytes) {
    return { ok: false, message: "Request body is too large" };
  }
  if (request.body === null) return { ok: true, value: undefined };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      const chunk: unknown = result.value;
      if (!(chunk instanceof Uint8Array)) {
        await reader.cancel();
        return { ok: false, message: "Request body must be valid JSON" };
      }
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, message: "Request body is too large" };
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return { ok: true, value: undefined };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.trim() === "") return { ok: true, value: undefined };
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, message: "Request body must be valid JSON" };
  }
}
