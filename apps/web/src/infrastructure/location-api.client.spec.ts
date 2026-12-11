import { describe, expect, it, vi } from "vitest";
import { LocationApiClient } from "./location-api.client";

function answering(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

describe("LocationApiClient", () => {
  it("reads the system the character is in", async () => {
    const fetchFn = answering({ status: "located", systemId: 30000142 });

    await expect(new LocationApiClient(fetchFn).current()).resolves.toEqual({
      kind: "ok",
      value: { status: "located", systemId: 30000142 },
    });
    expect(fetchFn).toHaveBeenCalledWith("/api/location");
  });

  it("reads a missing scope", async () => {
    await expect(
      new LocationApiClient(answering({ status: "scopeMissing" })).current(),
    ).resolves.toEqual({ kind: "ok", value: { status: "scopeMissing" } });
  });

  it.each([
    [401, "unauthorized"],
    [503, "unavailable"],
  ])("passes on the error of a %i answer", async (status, code) => {
    const fetchFn = answering({ error: { code, message: "no" } }, status);

    await expect(new LocationApiClient(fetchFn).current()).resolves.toEqual({
      kind: "error",
      code,
    });
  });

  it("fails on another shape, or when the server cannot be reached", async () => {
    const failed = { kind: "error", code: "internal" };

    await expect(
      new LocationApiClient(answering({ status: "located" })).current(),
    ).resolves.toEqual(failed);
    await expect(
      new LocationApiClient(() => Promise.reject(new Error("offline"))).current(),
    ).resolves.toEqual(failed);
  });
});
