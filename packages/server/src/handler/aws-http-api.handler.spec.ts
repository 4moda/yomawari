import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiReply, ApiRoute } from "./api.routes";
import { createAwsHttpApiHandler, type AwsHttpApiEvent } from "./aws-http-api.handler";
import { createHttpHandler, RequiredOrigin } from "./http.handler";

function answer(reply: ApiReply): ApiRoute["handle"] {
  return () => Promise.resolve(reply);
}

const WEB = "https://app.example.test";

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
    handle: ({ query, queries, cookies }) =>
      Promise.resolve({ status: 200, body: { query, queries, cookies } }),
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
    path: "/api/guarded",
    access: "session",
    responses: [200, 401],
    refuse: ({ cookies }) =>
      Promise.resolve(
        cookies["__Host-yomawari_session"] === "valid"
          ? null
          : {
              status: 401,
              body: { error: { code: "unauthorized", message: "Login required" } },
              noStore: true,
            },
      ),
    handle: ({ body }) => Promise.resolve({ status: 200, body: { received: body ?? null } }),
  },
  {
    method: "GET",
    path: "/api/large",
    access: "public",
    responses: [200],
    compress: true,
    handle: answer({ status: 200, body: { text: "x".repeat(10_000) } }),
  },
  {
    method: "GET",
    path: "/api/away",
    access: "public",
    responses: [302],
    handle: answer({
      status: 302,
      location: "https://sso.example.test/authorize",
      cookies: [
        { name: "yomawari_login", value: "", path: "/api/auth", secure: true, maxAgeSeconds: 0 },
        {
          name: "__Host-yomawari_session",
          value: "sess-123",
          path: "/",
          secure: true,
          maxAgeSeconds: 3600,
        },
      ],
      noStore: true,
    }),
  },
  {
    method: "GET",
    path: "/api/broken",
    access: "public",
    responses: [200],
    handle: () => Promise.reject(new Error("secret detail")),
  },
];

const handler = createAwsHttpApiHandler(
  createHttpHandler(routes, { webOrigin: WEB, originRequirement: new RequiredOrigin() }),
);

interface EventOptions {
  readonly method?: string;
  readonly rawPath: string;
  readonly rawQueryString?: string;
  readonly queryStringParameters?: Readonly<Record<string, string>>;
  readonly cookies?: readonly string[];
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | null;
  readonly isBase64Encoded?: boolean;
}

/** Builds a synthetic AWS API Gateway HTTP API payload v2.0 event for `/api/{proxy+}`. */
function gatewayEvent(options: EventOptions): AwsHttpApiEvent {
  const method = options.method ?? "GET";
  const proxy = options.rawPath.replace(/^\/api\//, "");
  return {
    version: "2.0",
    routeKey: "ANY /api/{proxy+}",
    rawPath: options.rawPath,
    rawQueryString: options.rawQueryString ?? "",
    ...(options.cookies !== undefined ? { cookies: options.cookies } : {}),
    headers: {
      host: "api.example.test",
      ...options.headers,
    },
    ...(options.queryStringParameters !== undefined
      ? { queryStringParameters: options.queryStringParameters }
      : {}),
    pathParameters: { proxy },
    ...(options.body !== undefined ? { body: options.body } : {}),
    isBase64Encoded: options.isBase64Encoded ?? false,
    requestContext: {
      accountId: "123456789012",
      apiId: "testapi123",
      domainName: "api.example.test",
      domainPrefix: "api",
      http: {
        method,
        path: options.rawPath,
        protocol: "HTTP/1.1",
        sourceIp: "198.51.100.1",
        userAgent: "vitest",
      },
      requestId: "req-1",
      routeKey: "ANY /api/{proxy+}",
      stage: "$default",
      time: "18/Dec/2026:00:00:00 +0000",
      timeEpoch: 1797552000000,
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createAwsHttpApiHandler", () => {
  it("preserves empty and duplicated query values, raw encoding and payload-v2 cookies", async () => {
    const result = await handler(
      gatewayEvent({
        rawPath: "/api/echo",
        rawQueryString: "a=1&b=x%20y&a=2&name=Alpha%2C%20Pilot&name=Beta%20Pilot&blank=&blank=x",
        // API Gateway v2 joins duplicate keys with commas in queryStringParameters;
        // the adapter must rely on rawQueryString so commas and duplicates stay intact.
        queryStringParameters: {
          a: "1,2",
          b: "x y",
          name: "Alpha, Pilot,Beta Pilot",
          blank: ",x",
        },
        cookies: ["c=3", "d=x%20z"],
      }),
    );

    expect(result.statusCode).toBe(200);
    expect(result.isBase64Encoded).toBe(false);
    expect(result.headers["content-type"]).toContain("application/json");
    expect(JSON.parse(result.body)).toEqual({
      query: { a: "1", b: "x y", name: "Alpha, Pilot", blank: "" },
      queries: {
        a: ["1", "2"],
        b: ["x y"],
        name: ["Alpha, Pilot", "Beta Pilot"],
        blank: ["", "x"],
      },
      cookies: { c: "3", d: "x z" },
    });
  });

  it("extracts path parameters from rawPath", async () => {
    const result = await handler(gatewayEvent({ rawPath: "/api/items/42%20Pilot" }));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ params: { id: "42 Pilot" } });
  });

  it("returns 302 redirects and multiple Set-Cookie values only in payload-v2 cookies", async () => {
    const result = await handler(gatewayEvent({ rawPath: "/api/away" }));

    expect(result.statusCode).toBe(302);
    expect(result.body).toBe("");
    expect(result.isBase64Encoded).toBe(false);
    expect(result.headers["location"]).toBe("https://sso.example.test/authorize");
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.cookies).toEqual([
      "yomawari_login=; Max-Age=0; Path=/api/auth; HttpOnly; Secure; SameSite=Lax",
      "__Host-yomawari_session=sess-123; Max-Age=3600; Path=/; HttpOnly; Secure; SameSite=Lax",
    ]);
    const headerNames = Object.keys(result.headers).map((name) => name.toLowerCase());
    expect(headerNames).not.toContain("set-cookie");
  });

  it("returns a gzip answer as base64", async () => {
    const result = await handler(
      gatewayEvent({ rawPath: "/api/large", headers: { "accept-encoding": "gzip, br" } }),
    );

    expect(result.headers["content-encoding"]).toBe("gzip");
    expect(result.isBase64Encoded).toBe(true);
    expect(JSON.parse(gunzipSync(Buffer.from(result.body, "base64")).toString())).toEqual({
      text: "x".repeat(10_000),
    });
  });

  it("returns 204 No Content with an empty body and no-store header", async () => {
    const result = await handler(
      gatewayEvent({
        method: "DELETE",
        rawPath: "/api/deletable",
        headers: { origin: WEB },
      }),
    );

    expect(result.statusCode).toBe(204);
    expect(result.body).toBe("");
    expect(result.isBase64Encoded).toBe(false);
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.cookies).toBeUndefined();
  });

  it("accepts plain JSON, base64-encoded JSON, and omitted bodies, and rejects malformed or oversized bodies", async () => {
    const plain = await handler(
      gatewayEvent({
        method: "PUT",
        rawPath: "/api/echo-body",
        headers: { origin: WEB, "content-type": "application/json" },
        body: JSON.stringify({ watchRange: 4 }),
      }),
    );
    expect(plain.statusCode).toBe(200);
    expect(JSON.parse(plain.body)).toEqual({ received: { watchRange: 4 } });

    const encoded = await handler(
      gatewayEvent({
        method: "PUT",
        rawPath: "/api/echo-body",
        headers: { origin: WEB, "content-type": "application/json" },
        body: Buffer.from(JSON.stringify({ watchRange: 6 }), "utf-8").toString("base64"),
        isBase64Encoded: true,
      }),
    );
    expect(encoded.statusCode).toBe(200);
    expect(JSON.parse(encoded.body)).toEqual({ received: { watchRange: 6 } });

    const omitted = await handler(
      gatewayEvent({
        method: "PUT",
        rawPath: "/api/echo-body",
        headers: { origin: WEB },
      }),
    );
    expect(omitted.statusCode).toBe(200);
    expect(JSON.parse(omitted.body)).toEqual({ received: null });

    const malformedBase64 = await handler(
      gatewayEvent({
        method: "PUT",
        rawPath: "/api/echo-body",
        headers: { origin: WEB, "content-type": "application/json" },
        body: Buffer.from("{not json", "utf-8").toString("base64"),
        isBase64Encoded: true,
      }),
    );
    expect(malformedBase64.statusCode).toBe(400);
    expect(JSON.parse(malformedBase64.body)).toEqual({
      error: { code: "badRequest", message: "Request body must be valid JSON" },
    });

    const oversized = await handler(
      gatewayEvent({
        method: "PUT",
        rawPath: "/api/echo-body",
        headers: { origin: WEB, "content-type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(65 * 1024) }),
      }),
    );
    expect(oversized.statusCode).toBe(400);
    expect(JSON.parse(oversized.body)).toEqual({
      error: { code: "badRequest", message: "Request body is too large" },
    });
  });

  it("retains session refusal before JSON parsing and allows authenticated requests with payload-v2 cookies", async () => {
    const refused = await handler(
      gatewayEvent({
        method: "POST",
        rawPath: "/api/guarded",
        headers: { origin: WEB, "content-type": "application/json" },
        body: "{not json",
      }),
    );
    expect(refused.statusCode).toBe(401);
    expect(refused.headers["cache-control"]).toBe("no-store");
    expect(JSON.parse(refused.body)).toEqual({
      error: { code: "unauthorized", message: "Login required" },
    });

    const allowed = await handler(
      gatewayEvent({
        method: "POST",
        rawPath: "/api/guarded",
        cookies: ["__Host-yomawari_session=valid"],
        headers: { origin: WEB, "content-type": "application/json" },
        body: JSON.stringify({ ok: true }),
      }),
    );
    expect(allowed.statusCode).toBe(200);
    expect(JSON.parse(allowed.body)).toEqual({ received: { ok: true } });
  });

  it("retains Origin and Sec-Fetch-Site CSRF refusal on unsafe methods", async () => {
    const wrongOrigin = await handler(
      gatewayEvent({
        method: "POST",
        rawPath: "/api/thing",
        headers: { origin: "https://evil.test", "content-type": "application/json" },
        body: "{}",
      }),
    );
    const crossSite = await handler(
      gatewayEvent({
        method: "PUT",
        rawPath: "/api/echo-body",
        headers: { origin: WEB, "sec-fetch-site": "cross-site" },
        body: "{}",
      }),
    );
    const sameOrigin = await handler(
      gatewayEvent({
        method: "POST",
        rawPath: "/api/thing",
        headers: { origin: WEB, "sec-fetch-site": "same-origin" },
      }),
    );

    expect(wrongOrigin.statusCode).toBe(403);
    expect(JSON.parse(wrongOrigin.body)).toEqual({
      error: { code: "forbidden", message: "Requests from other origins are refused" },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(sameOrigin.statusCode).toBe(200);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "refuses %s without Origin before reaching a route, regardless of content type or fetch metadata",
    async (method) => {
      for (const contentType of [
        "application/json",
        "text/plain",
        "application/x-www-form-urlencoded",
      ]) {
        const result = await handler(
          gatewayEvent({
            method,
            rawPath: "/api/guarded",
            cookies: ["__Host-yomawari_session=valid"],
            headers: { "content-type": contentType, "sec-fetch-site": "same-origin" },
            body: "{not json",
          }),
        );
        expect(result.statusCode).toBe(403);
        expect(result.headers["cache-control"]).toBe("no-store");
        expect(JSON.parse(result.body)).toEqual({
          error: { code: "forbidden", message: "Requests from other origins are refused" },
        });
      }
    },
  );

  it.each([
    "",
    "null",
    "https://sibling.example.test",
    `${WEB}.evil.test`,
    `${WEB}/`,
    `${WEB}:443`,
  ])(
    "refuses nonmatching Origin %j even with same-site metadata and a valid session cookie",
    async (origin) => {
      const result = await handler(
        gatewayEvent({
          method: "POST",
          rawPath: "/api/guarded",
          cookies: ["__Host-yomawari_session=valid"],
          headers: { origin, "sec-fetch-site": "same-site" },
        }),
      );
      expect(result.statusCode).toBe(403);
    },
  );

  it.each(["GET", "HEAD", "OPTIONS"])("keeps %s without Origin available", async (method) => {
    const result = await handler(gatewayEvent({ method, rawPath: "/api/thing" }));
    expect(result.statusCode).toBe(method === "OPTIONS" ? 404 : 200);
    expect(result.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("returns 404 for unknown paths and 500 without leaking internal error details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const missing = await handler(gatewayEvent({ rawPath: "/api/unknown" }));
    expect(missing.statusCode).toBe(404);
    expect(JSON.parse(missing.body)).toEqual({
      error: { code: "notFound", message: "No API at GET /api/unknown" },
    });

    const failed = await handler(gatewayEvent({ rawPath: "/api/broken" }));
    expect(failed.statusCode).toBe(500);
    expect(failed.body).not.toContain("secret detail");
    expect(JSON.parse(failed.body)).toEqual({
      error: { code: "internal", message: "Internal server error" },
    });
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed Gateway payloads with a generic 400 and zero raw logs or echoed secrets, while preserving good requests", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warnLog = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const infoLog = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const fakeCode = "fake-sso-code-999";
    const fakeState = "fake-sso-state-888";
    const fakeCookie = "fake-session-cookie-777";

    const baseEvent = gatewayEvent({
      rawPath: "/api/echo",
      rawQueryString: `code=${fakeCode}&state=${fakeState}`,
      cookies: [`__Host-yomawari_session=${fakeCookie}`],
    });

    const malformedEvents: readonly AwsHttpApiEvent[] = [
      {
        ...baseEvent,
        requestContext: { ...baseEvent.requestContext, domainName: "invalid host name" },
      },
      {
        ...baseEvent,
        rawPath: "relative/without-leading-slash",
      },
      {
        ...baseEvent,
        headers: { ...baseEvent.headers, "x-bad\r\nheader": fakeCode },
      },
      {
        ...baseEvent,
        body: "unexpected-get-body",
      },
      {
        ...gatewayEvent({
          method: "PUT",
          rawPath: "/api/echo-body",
          rawQueryString: `code=${fakeCode}&state=${fakeState}`,
          headers: { origin: WEB, "content-type": "application/json" },
          body: "%%%not-valid-base64%%%",
          isBase64Encoded: true,
        }),
      },
    ];

    for (const malformed of malformedEvents) {
      const result = await handler(malformed);
      expect(result.statusCode).toBe(400);
      expect(result.isBase64Encoded).toBe(false);
      expect(result.cookies).toBeUndefined();
      expect(result.headers["content-type"]).toContain("application/json");
      expect(JSON.parse(result.body)).toEqual({
        error: { code: "badRequest", message: "Invalid request" },
      });

      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(fakeCode);
      expect(serialized).not.toContain(fakeState);
      expect(serialized).not.toContain(fakeCookie);
    }

    expect(errorLog).not.toHaveBeenCalled();
    expect(warnLog).not.toHaveBeenCalled();
    expect(infoLog).not.toHaveBeenCalled();

    const good = await handler(gatewayEvent({ rawPath: "/api/thing" }));
    expect(good.statusCode).toBe(200);
    expect(JSON.parse(good.body)).toEqual({ name: "thing" });
  });

  it("uses AWS payload-v2 top-level cookies over any stray cookie header", async () => {
    const result = await handler(
      gatewayEvent({
        rawPath: "/api/echo",
        headers: { cookie: "stale=from-header" },
        cookies: ["session=from-v2-array", "other=ok"],
      }),
    );

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual({
      query: {},
      queries: {},
      cookies: { session: "from-v2-array", other: "ok" },
    });
  });
  it("correlates an HTTP failure through the Lambda adapter using Gateway context, not a caller header", async () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const unavailable = createAwsHttpApiHandler(
      createHttpHandler(
        [
          {
            method: "GET",
            path: "/api/items/:id",
            access: "public",
            responses: [503],
            handle: answer({ status: 503, body: { error: "SENTINEL_BODY" } }),
          },
        ],
        { webOrigin: WEB, originRequirement: new RequiredOrigin() },
      ),
    );
    const result = await unavailable(
      gatewayEvent({
        rawPath: "/api/items/SENTINEL_PILOT",
        rawQueryString: "state=SENTINEL_QUERY",
        headers: { "x-amzn-requestid": "SENTINEL_CLIENT_OVERRIDE" },
        cookies: ["session=SENTINEL_COOKIE"],
      }),
    );
    expect(result.statusCode).toBe(503);
    expect(debug).not.toHaveBeenCalled();
    expect(warn.mock.calls).toEqual([
      [
        {
          event: "http_response_error",
          method: "GET",
          route: "/api/items/:id",
          status: 503,
          apiGatewayRequestId: "req-1",
        },
      ],
    ]);
  });
  it("logs a single safe DEBUG result only for the cloud API", async () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const app = createHttpHandler(
      [
        {
          method: "GET",
          path: "/api/items/:id",
          access: "public",
          responses: [200],
          handle: answer({ status: 200, body: { secret: "SENTINEL_BODY" } }),
        },
      ],
      { webOrigin: WEB, originRequirement: new RequiredOrigin() },
    );
    await app.request("/api/items/SENTINEL_LOCAL");
    expect(debug).not.toHaveBeenCalled();
    const result = await createAwsHttpApiHandler(app)(
      gatewayEvent({
        rawPath: "/api/items/SENTINEL_PILOT",
        rawQueryString: "state=SENTINEL_QUERY",
        headers: { "x-amzn-requestid": "SENTINEL_CLIENT_OVERRIDE" },
        cookies: ["session=SENTINEL_COOKIE"],
      }),
    );
    expect(result.statusCode).toBe(200);
    expect(debug.mock.calls).toEqual([
      [
        {
          event: "http_response",
          method: "GET",
          route: "/api/items/:id",
          status: 200,
          apiGatewayRequestId: "req-1",
        },
      ],
    ]);
  });
});
