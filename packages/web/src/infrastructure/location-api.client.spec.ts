import { describe, expect, it, vi } from "vitest";
import { LocationApiClient } from "./location-api.client";

function answering(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

describe("LocationApiClient", () => {
  it("reads the system the character is in", async () => {
    const fetchFn = answering({ systemId: 30000142 });

    await expect(new LocationApiClient(fetchFn).current(90000001)).resolves.toEqual({
      kind: "ok",
      value: { systemId: 30000142 },
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/v1/characters/90000001/location");
    expect(fetchFn.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("reads a missing scope from a 403 error with reason scopeMissing", async () => {
    await expect(
      new LocationApiClient(
        answering(
          { error: { code: "forbidden", message: "missing", reason: "scopeMissing" } },
          403,
        ),
      ).current(90000001),
    ).resolves.toEqual({ kind: "error", code: "forbidden", reason: "scopeMissing" });
  });

  it.each([
    [401, "unauthorized"],
    [503, "unavailable"],
  ])("passes on the error of a %i answer", async (status, code) => {
    const fetchFn = answering({ error: { code, message: "no" } }, status);

    await expect(new LocationApiClient(fetchFn).current(90000001)).resolves.toEqual({
      kind: "error",
      code,
    });
  });

  it("gives up on a request that gets no answer in 10 seconds", async () => {
    const timeout = new AbortController();
    const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    const silent: typeof fetch = (_, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });

    const answer = new LocationApiClient(silent).current(90000001);
    timeout.abort();

    await expect(answer).resolves.toEqual({ kind: "error", code: "internal" });
    expect(spy).toHaveBeenCalledWith(10_000);
    spy.mockRestore();
  });

  it("fails on another shape, or when the server cannot be reached", async () => {
    const failed = { kind: "error", code: "internal" };

    await expect(
      new LocationApiClient(answering({ status: "located" })).current(90000001),
    ).resolves.toEqual(failed);
    await expect(
      new LocationApiClient(() => Promise.reject(new Error("offline"))).current(90000001),
    ).resolves.toEqual(failed);
  });
});
