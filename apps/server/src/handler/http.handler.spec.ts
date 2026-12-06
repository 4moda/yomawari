import { describe, expect, it } from "vitest";
import type { ApiRoute } from "./api.routes";
import { createHttpHandler } from "./http.handler";

const routes: readonly ApiRoute[] = [
  { method: "GET", path: "/api/thing", handle: () => ({ status: 200, body: { name: "thing" } }) },
  { method: "POST", path: "/api/thing", handle: () => ({ status: 200, body: { saved: true } }) },
  { method: "GET", path: "/api/echo", handle: ({ query }) => ({ status: 200, body: query }) },
  { method: "GET", path: "/api/missing", handle: () => ({ status: 404, body: { gone: true } }) },
];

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

  it("returns 404 for paths and methods not in the table", async () => {
    const app = createHttpHandler(routes);

    expect((await app.request("/api/other")).status).toBe(404);
    expect((await app.request("/api/thing", { method: "DELETE" })).status).toBe(404);
  });
});
