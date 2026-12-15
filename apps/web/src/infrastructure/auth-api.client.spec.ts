import { describe, expect, it, vi } from "vitest";
import { AuthApiClient } from "./auth-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const loggedIn = { character: { id: 91000001, name: "Some Pilot" }, loginAvailable: true };

describe("AuthApiClient", () => {
  it("asks who is logged in", async () => {
    const fetchFn = answering(200, loggedIn);

    const result = await new AuthApiClient(fetchFn).me();

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/sessions/current");
    expect(result).toEqual({ kind: "ok", value: loggedIn });
  });

  it("logs out with a DELETE", async () => {
    const fetchFn = answering(200, { character: null, loginAvailable: true });

    const result = await new AuthApiClient(fetchFn).logout();

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/sessions/current", { method: "DELETE" });
    expect(result).toEqual({ kind: "ok", value: { character: null, loginAvailable: true } });
  });

  it("gives the code of an error body", async () => {
    const fetchFn = answering(403, { error: { code: "forbidden", message: "Other origin" } });

    expect(await new AuthApiClient(fetchFn).logout()).toEqual({ kind: "error", code: "forbidden" });
  });

  it.each([
    ["a body of another shape", 200, { character: { id: "1", name: "x" }, loginAvailable: true }],
    ["a failed status without an error body", 502, loggedIn],
  ])("treats %s as internal", async (_name, status, body) => {
    expect(await new AuthApiClient(answering(status, body)).me()).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("treats a failed request as internal", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));

    expect(await new AuthApiClient(fetchFn).me()).toEqual({ kind: "error", code: "internal" });
  });
});
