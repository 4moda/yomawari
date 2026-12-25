import { isGatewayRequest, log } from "../utils/logger";
import { Hono, type Context } from "hono";
import { compress } from "hono/compress";
import { getCookie, setCookie } from "hono/cookie";
import { routePath } from "hono/route";
import { apiError } from "@yomawari/shared/api-error";
import type { ApiReply, ApiRequest, ApiRoute } from "./api.routes";

export interface HttpHandlerOptions {
  /** The web's origin: the only one an unsafe method (POST, PUT, …) may come from (ADR 0010). */
  readonly webOrigin: string;
  /** Chosen by the composition root, never inferred from request headers or runtime flags. */
  readonly originRequirement: OriginRequirement;
}

/** Additional Origin presence check; shared mismatch/cross-site checks always apply. */
export interface OriginRequirement {
  isSatisfied(origin: string | undefined): boolean;
}

export class RequiredOrigin implements OriginRequirement {
  isSatisfied(origin: string | undefined): boolean {
    return origin !== undefined;
  }
}

/** Local non-browser clients may omit Origin. This does not disable the shared CSRF checks. */
export class NoOriginRequirement implements OriginRequirement {
  isSatisfied(): boolean {
    return true;
  }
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
  app.use(async (c, next) => {
    await next();
    if (isGatewayRequest() && c.res.status < 500) {
      log.debug({
        event: "http_response",
        method: ALLOWED_LOG_METHODS.has(c.req.method) ? c.req.method : "UNKNOWN",
        route: routePath(c, -1) || "unmatched",
        status: c.res.status,
      });
    }
  });
  // Cross-site request forgery: a request that can change something (any method but GET, HEAD,
  // OPTIONS; any content type) is refused when the browser says it comes from another origin.
  // On localhost every port is the same site, so SameSite=Lax alone is not enough. Browsers send
  // Origin on such requests. The composition root chooses whether local clients may omit it.
  // Never add CORS: it would let other origins read the answers.
  app.use(async (c, next) => {
    const origin = c.req.header("origin");
    const crossSite =
      !options.originRequirement.isSatisfied(origin) ||
      (origin !== undefined && origin !== options.webOrigin) ||
      c.req.header("sec-fetch-site") === "cross-site";
    if (!SAFE_METHODS.has(c.req.method) && crossSite) {
      c.header("Cache-Control", "no-store");
      return c.json(apiError("forbidden", "Requests from other origins are refused"), 403);
    }
    return next();
  });
  for (const route of routes) {
    if (route.compress) app.use(route.path, compress({ encoding: "gzip" }));
    app.on(route.method, route.path, async (c) => {
      if (route.requiresWebOrigin && c.req.header("origin") !== options.webOrigin) {
        c.header("Cache-Control", "no-store");
        return c.json(apiError("forbidden", "Same-origin request required"), 403);
      }
      const request: ApiRequest = {
        // Hono cannot infer named params from a runtime route table; keep its decoded values.
        params: Object.fromEntries(
          Object.entries<unknown>(c.req.param()).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        ),
        query: definedValues(c.req.query()),
        queries: definedValues(c.req.queries()),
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
    log.error({ event: "http_unhandled_error", method, route: routePath(c), status: 500 });
    return c.json(apiError("internal", "Internal server error"), 500);
  });
  return app;
}

function definedValues<T>(values: Record<string, T | undefined>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, T] => entry[1] !== undefined),
  );
}

function send(c: Context, reply: ApiReply): Response {
  if (reply.status >= 500) {
    log.error({
      event: "http_response_error",
      method: ALLOWED_LOG_METHODS.has(c.req.method) ? c.req.method : "UNKNOWN",
      route: routePath(c),
      status: reply.status,
    });
  }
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
