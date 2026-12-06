import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiReply, ApiRoute } from "./api.routes";
import { createHttpHandler } from "./http.handler";

function answer(reply: ApiReply): ApiRoute["handle"] {
  return () => Promise.resolve(reply);
}

const routes: readonly ApiRoute[] = [
  { method: "GET", path: "/api/thing", handle: answer({ status: 200, body: { name: "thing" } }) },
  { method: "POST", path: "/api/thing", handle: answer({ status: 200, body: { saved: true } }) },
  {
    method: "GET",
    path: "/api/echo",
    handle: ({ query }) => Promise.resolve({ status: 200, body: query }),
  },
  { method: "GET", path: "/api/missing", handle: answer({ status: 404, body: { gone: true } }) },
  { method: "GET", path: "/api/broken", handle: () => Promise.reject(new Error("secret detail")) },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createHttpHandler", () => {
  it("answers each route with the result as JSON", async () => {
    const app = createHttpHandler(routes);

    const got = await app.request("/api/thing");
    const posted = await app.request("/api/thing", { method: "POST" });

    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toContain("application/json");
    expect(await got.json()).toEqual({ name: "thing" });
    expect(await posted.json()).toEqual({ saved: true });
  });

  it("passes the query to the route, the first value of a repeated name", async () => {
    const response = await createHttpHandler(routes).request("/api/echo?a=1&b=x%20y&a=2");

    expect(await response.json()).toEqual({ a: "1", b: "x y" });
  });

  it("sends the status the route gives, with its body", async () => {
    const response = await createHttpHandler(routes).request("/api/missing");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ gone: true });
  });

  it("answers an unknown path with a notFound error body", async () => {
    const response = await createHttpHandler(routes).request("/api/other");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "notFound", message: "No API at GET /api/other" },
    });
  });

  it("answers a method not in the table with a notFound error body", async () => {
    const response = await createHttpHandler(routes).request("/api/thing", { method: "DELETE" });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "notFound", message: "No API at DELETE /api/thing" },
    });
  });

  it("answers a thrown error with 500 and a generic body, and logs the error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await createHttpHandler(routes).request("/api/broken");

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "internal", message: "Internal server error" },
    });
    expect(log).toHaveBeenCalledWith("GET /api/broken failed:", expect.any(Error));
  });
});
