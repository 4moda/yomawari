import { describe, expect, it } from "vitest";
import type { ApiRoute } from "./api.routes";
import { createHttpHandler } from "./http.handler";

const routes: readonly ApiRoute[] = [
  { method: "GET", path: "/api/thing", handle: () => ({ name: "thing" }) },
  { method: "POST", path: "/api/thing", handle: () => ({ saved: true }) },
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

  it("returns 404 for paths and methods not in the table", async () => {
    const app = createHttpHandler(routes);

    expect((await app.request("/api/other")).status).toBe(404);
    expect((await app.request("/api/thing", { method: "DELETE" })).status).toBe(404);
  });
});
