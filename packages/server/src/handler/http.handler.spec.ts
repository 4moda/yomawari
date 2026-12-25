import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiReply, ApiRoute } from "./api.routes";
import { createHttpHandler, NoOriginRequirement } from "./http.handler";

function answer(reply: ApiReply): ApiRoute["handle"] {
  return () => Promise.resolve(reply);
}

const WEB = "http://localhost:5173";

const LARGE = { text: "x".repeat(10_000) };

const routes: readonly ApiRoute[] = [
  {
    method: "GET",
    path: "/api/thing",
    access: "public",
    responses: [200],
    handle: answer({ status: 200, body: { name: "thing" } }),
  },
  {
    method: "POST",
    path: "/api/thing",
    access: "public",
    responses: [200],
    handle: answer({ status: 200, body: { saved: true } }),
  },
  {
    method: "PUT",
    path: "/api/echo-body",
    access: "public",
    responses: [200],
    handle: ({ body }) => Promise.resolve({ status: 200, body: { received: body ?? null } }),
  },
  {
    method: "GET",
    path: "/api/echo",
    access: "public",
    responses: [200],
    handle: ({ query, cookies }) => Promise.resolve({ status: 200, body: { query, cookies } }),
  },
  {
    method: "GET",
    path: "/api/items/:id",
    access: "public",
    responses: [200],
    handle: ({ params }) => Promise.resolve({ status: 200, body: { params } }),
  },
  {
    method: "DELETE",
    path: "/api/deletable",
    access: "public",
    responses: [204],
    handle: answer({ status: 204, noStore: true }),
  },
  {
    method: "POST",
    path: "/api/big",
    access: "public",
    responses: [200],
    maxBodyBytes: 200 * 1024,
    handle: answer({ status: 200, body: { saved: true } }),
  },
  {
    method: "POST",
    path: "/api/guarded",
    access: "public",
    responses: [200, 401],
    refuse: ({ cookies }) =>
      Promise.resolve(cookies["in"] === "1" ? null : { status: 401, body: { refused: true } }),
    handle: ({ body }) => Promise.resolve({ status: 200, body: { received: body } }),
  },
  {
    method: "GET",
    path: "/api/large",
    access: "public",
    responses: [200],
    compress: true,
    handle: answer({ status: 200, body: LARGE, noStore: true }),
  },
  {
    method: "GET",
    path: "/api/missing",
    access: "public",
    responses: [404],
    handle: answer({ status: 404, body: { gone: true } }),
  },
  {
    method: "GET",
    path: "/api/broken",
    access: "public",
    responses: [200],
    handle: () => Promise.reject(new Error("secret detail")),
  },
  {
    method: "GET",
    path: "/api/broken/:id",
    access: "public",
    responses: [200],
    handle: () => Promise.reject(new Error("SENTINEL_HTTP_ERR_MSG_98765")),
  },
  {
    method: "GET",
    path: "/api/away",
    access: "public",
    responses: [302],
    handle: answer({
      status: 302,
      location: "https://example.test/next",
      cookies: [
        { name: "a", value: "1", path: "/api/auth", secure: false, maxAgeSeconds: 600 },
        { name: "__Host-b", value: "", path: "/", secure: true, maxAgeSeconds: 0 },
      ],
      noStore: true,
    }),
  },
];

const app = createHttpHandler(routes, {
  webOrigin: WEB,
  originRequirement: new NoOriginRequirement(),
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createHttpHandler", () => {
  it("answers each route with the result as JSON or 204 without a body", async () => {
    const got = await app.request("/api/thing");
    const posted = await app.request("/api/thing", { method: "POST", headers: { Origin: WEB } });
    const deleted = await app.request("/api/deletable", {
      method: "DELETE",
      headers: { Origin: WEB },
    });

    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toContain("application/json");
    expect(await got.json()).toEqual({ name: "thing" });
    expect(await posted.json()).toEqual({ saved: true });
    expect(deleted.status).toBe(204);
    expect(deleted.headers.get("cache-control")).toBe("no-store");
    expect(await deleted.text()).toBe("");
  });

  it("passes path parameters, the query (first value of a repeated name), and cookies to the route", async () => {
    const response = await app.request("/api/echo?a=1&b=x%20y&a=2", {
      headers: { Cookie: "c=3; d=x%20z" },
    });
    const paramResponse = await app.request("/api/items/42");

    expect(await response.json()).toEqual({
      query: { a: "1", b: "x y" },
      cookies: { c: "3", d: "x z" },
    });
    expect(await paramResponse.json()).toEqual({ params: { id: "42" } });
  });

  it("sends gzip only for a route that asks for it, to a client that takes it", async () => {
    const headers = { "Accept-Encoding": "gzip, deflate, br, zstd" };
    const large = await app.request("/api/large", { headers });
    const plain = await app.request("/api/large");
    const other = await app.request("/api/thing", { headers });

    expect(large.headers.get("content-encoding")).toBe("gzip");
    expect(large.headers.get("cache-control")).toBe("no-store");
    expect(JSON.parse(gunzipSync(await large.arrayBuffer()).toString())).toEqual(LARGE);
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(await plain.json()).toEqual(LARGE);
    expect(other.headers.get("content-encoding")).toBeNull();
  });

  it("sends the status the route gives, with its body", async () => {
    const response = await app.request("/api/missing");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ gone: true });
  });

  it("redirects and sets the route's cookies, HttpOnly and SameSite=Lax", async () => {
    const response = await app.request("/api/away");

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://example.test/next");
    expect(response.headers.getSetCookie()).toEqual([
      "a=1; Max-Age=600; Path=/api/auth; HttpOnly; SameSite=Lax",
      "__Host-b=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax",
    ]);
  });

  it("refuses a POST or PUT from another origin, whatever its content type, with 403", async () => {
    const post = (headers: Record<string, string>) =>
      app.request("/api/thing", { method: "POST", headers });
    const put = (headers: Record<string, string>) =>
      app.request("/api/echo-body", { method: "PUT", headers, body: JSON.stringify({ ok: true }) });

    const json = await post({ Origin: "http://evil.test", "Content-Type": "application/json" });
    const otherPort = await post({
      Origin: "http://localhost:4000",
      "Sec-Fetch-Site": "same-site",
    });
    const crossSite = await post({ "Sec-Fetch-Site": "cross-site" });
    const putOtherOrigin = await put({
      Origin: "http://evil.test",
      "Content-Type": "application/json",
    });
    const putCrossSite = await put({ "Sec-Fetch-Site": "cross-site" });

    for (const refused of [json, otherPort, crossSite, putOtherOrigin, putCrossSite]) {
      expect(refused.status).toBe(403);
    }
    expect(await json.json()).toEqual({
      error: { code: "forbidden", message: "Requests from other origins are refused" },
    });
  });

  it("takes a larger body where the route says so", async () => {
    const post = (bytes: number) =>
      app.request("/api/big", { method: "POST", body: JSON.stringify("x".repeat(bytes)) });

    expect((await post(100 * 1024)).status).toBe(200);
    expect((await post(200 * 1024)).status).toBe(400);
  });

  it("keeps local non-browser mutations without Origin available", async () => {
    const response = await app.request("/api/thing", { method: "POST" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ saved: true });
  });

  it("gives a route's refusal after reading the body away, not parsing it", async () => {
    const post = (cookie: string, body: string) =>
      new Request("http://localhost/api/guarded", {
        method: "POST",
        headers: { Cookie: cookie },
        body,
      });
    const refused = post("in=0", "{not json");

    const response = await app.request(refused);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ refused: true });
    // Consumed, so that a proxy can finish writing it.
    expect(refused.bodyUsed).toBe(true);
    expect(await (await app.request(post("in=1", "[1]"))).json()).toEqual({ received: [1] });
  });

  it("stops reading a refused body at the route's limit", async () => {
    let sent = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 16 * 1024;
        controller.enqueue(new Uint8Array(16 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });

    const response = await app.request(
      // `duplex` is what a streamed request body needs.
      new Request("http://localhost/api/guarded", {
        method: "POST",
        body,
        duplex: "half",
      }),
    );

    expect(response.status).toBe(401);
    expect(cancelled).toBe(true);
    expect(sent).toBeLessThan(128 * 1024);
  });

  it("parses JSON bodies for PUT, treats an empty body as undefined, and rejects malformed or oversized bodies", async () => {
    const ok = await app.request("/api/echo-body", {
      method: "PUT",
      headers: { Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({ watchRange: 4 }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ received: { watchRange: 4 } });

    const empty = await app.request("/api/echo-body", {
      method: "PUT",
      headers: { Origin: WEB },
    });
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ received: null });

    const malformed = await app.request("/api/echo-body", {
      method: "PUT",
      headers: { Origin: WEB, "Content-Type": "application/json" },
      body: "{not json",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({
      error: { code: "badRequest", message: "Request body must be valid JSON" },
    });

    const oversized = await app.request("/api/echo-body", {
      method: "PUT",
      headers: { Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({ pad: "x".repeat(65 * 1024) }),
    });
    expect(oversized.status).toBe(400);
    expect(await oversized.json()).toEqual({
      error: { code: "badRequest", message: "Request body is too large" },
    });

    const oversizedHeader = await app.request("/api/echo-body", {
      method: "PUT",
      headers: { Origin: WEB, "Content-Length": String(70 * 1024) },
      body: "{}",
    });
    expect(oversizedHeader.status).toBe(400);
    expect(await oversizedHeader.json()).toEqual({
      error: { code: "badRequest", message: "Request body is too large" },
    });
  });

  it("lets a POST through from the web's origin, and from a client that is no browser", async () => {
    const fromWeb = await app.request("/api/thing", {
      method: "POST",
      headers: { Origin: WEB, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" },
    });
    const noBrowser = await app.request("/api/thing", { method: "POST" });

    expect(fromWeb.status).toBe(200);
    expect(noBrowser.status).toBe(200);
  });

  it("lets a GET through from anywhere, and marks no-store answers", async () => {
    const response = await app.request("/api/away", { headers: { Origin: "http://evil.test" } });
    const plain = await app.request("/api/thing");

    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(plain.headers.get("cache-control")).toBeNull();
  });

  it("answers an unknown path with a notFound error body", async () => {
    const response = await app.request("/api/other");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "notFound", message: "No API at GET /api/other" },
    });
  });

  it("answers a method not in the table with a notFound error body", async () => {
    const response = await app.request("/api/thing", {
      method: "DELETE",
      headers: { Origin: WEB },
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "notFound", message: "No API at DELETE /api/thing" },
    });
  });

  it("answers a thrown error with 500 and a generic body, and logs fixed diagnostic metadata without raw errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await app.request("/api/broken");

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "internal", message: "Internal server error" },
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith({
      event: "http_unhandled_error",
      method: "GET",
      route: "/api/broken",
      status: 500,
    });
  });

  it("never logs raw error objects/messages, path params, query values, or cookies on unhandled errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const paramSentinel = "SENTINEL_PATH_PARAM_111";
    const queryCodeSentinel = "SENTINEL_QUERY_CODE_222";
    const queryStateSentinel = "SENTINEL_QUERY_STATE_333";
    const cookieSentinel = "SENTINEL_COOKIE_444";

    const response = await app.request(
      `/api/broken/${paramSentinel}?code=${queryCodeSentinel}&state=${queryStateSentinel}`,
      {
        headers: { Cookie: `__Host-yomawari_session=${cookieSentinel}` },
      },
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "internal", message: "Internal server error" },
    });
    expect(log).toHaveBeenCalledTimes(1);
    const args = log.mock.calls[0] ?? [];
    expect(args).toEqual([
      { event: "http_unhandled_error", method: "GET", route: "/api/broken/:id", status: 500 },
    ]);
    for (const arg of args) {
      expect(arg).not.toBeInstanceOf(Error);
    }
    const serialized = JSON.stringify(args);
    expect(serialized).not.toContain("SENTINEL_HTTP_ERR_MSG_98765");
    expect(serialized).not.toContain(paramSentinel);
    expect(serialized).not.toContain(queryCodeSentinel);
    expect(serialized).not.toContain(queryStateSentinel);
    expect(serialized).not.toContain(cookieSentinel);
  });
  it("logs returned 503 with the route and gateway request ID, not private request/response data", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const unavailable = createHttpHandler(
      [
        {
          method: "GET",
          path: "/api/items/:id",
          access: "public",
          responses: [503],
          handle: answer({ status: 503, body: { secret: "SENTINEL_BODY" } }),
        },
      ],
      { webOrigin: WEB, originRequirement: new NoOriginRequirement() },
    );
    const response = await unavailable.request(
      "/api/items/SENTINEL_ID?state=SENTINEL_QUERY",
      { headers: { Cookie: "session=SENTINEL_COOKIE" } },
      { requestContext: { requestId: "request-id=" } },
    );
    expect(response.status).toBe(503);
    expect(log.mock.calls).toEqual([
      [{ event: "http_response_error", method: "GET", route: "/api/items/:id", status: 503 }],
    ]);
    await app.request("/api/missing");
    expect(log).toHaveBeenCalledTimes(1);
  });
});
