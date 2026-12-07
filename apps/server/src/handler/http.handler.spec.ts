import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiReply, ApiRoute } from "./api.routes";
import { createHttpHandler } from "./http.handler";

function answer(reply: ApiReply): ApiRoute["handle"] {
  return () => Promise.resolve(reply);
}

const WEB = "http://localhost:5173";

const routes: readonly ApiRoute[] = [
  { method: "GET", path: "/api/thing", handle: answer({ status: 200, body: { name: "thing" } }) },
  { method: "POST", path: "/api/thing", handle: answer({ status: 200, body: { saved: true } }) },
  {
    method: "GET",
    path: "/api/echo",
    handle: ({ query, cookies }) => Promise.resolve({ status: 200, body: { query, cookies } }),
  },
  { method: "GET", path: "/api/missing", handle: answer({ status: 404, body: { gone: true } }) },
  { method: "GET", path: "/api/broken", handle: () => Promise.reject(new Error("secret detail")) },
  {
    method: "GET",
    path: "/api/away",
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

const app = createHttpHandler(routes, { webOrigin: WEB });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createHttpHandler", () => {
  it("answers each route with the result as JSON", async () => {
    const got = await app.request("/api/thing");
    const posted = await app.request("/api/thing", { method: "POST", headers: { Origin: WEB } });

    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toContain("application/json");
    expect(await got.json()).toEqual({ name: "thing" });
    expect(await posted.json()).toEqual({ saved: true });
  });

  it("passes the query (the first value of a repeated name) and the cookies to the route", async () => {
    const response = await app.request("/api/echo?a=1&b=x%20y&a=2", {
      headers: { Cookie: "c=3; d=x%20z" },
    });

    expect(await response.json()).toEqual({
      query: { a: "1", b: "x y" },
      cookies: { c: "3", d: "x z" },
    });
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

  it("refuses a POST from another origin, whatever its content type, with 403", async () => {
    const post = (headers: Record<string, string>) =>
      app.request("/api/thing", { method: "POST", headers });

    const json = await post({ Origin: "http://evil.test", "Content-Type": "application/json" });
    const otherPort = await post({
      Origin: "http://localhost:4000",
      "Sec-Fetch-Site": "same-site",
    });
    const crossSite = await post({ "Sec-Fetch-Site": "cross-site" });

    for (const refused of [json, otherPort, crossSite]) expect(refused.status).toBe(403);
    expect(await json.json()).toEqual({
      error: { code: "forbidden", message: "Requests from other origins are refused" },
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

  it("answers a thrown error with 500 and a generic body, and logs the error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await app.request("/api/broken");

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "internal", message: "Internal server error" },
    });
    expect(log).toHaveBeenCalledWith("GET /api/broken failed:", expect.any(Error));
  });
});
