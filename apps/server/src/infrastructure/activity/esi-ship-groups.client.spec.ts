import { afterEach, describe, expect, it, vi } from "vitest";
import { ESI_TYPES_RETRY_MS, ESI_TYPES_URL, EsiShipGroupsClient } from "./esi-ship-groups.client";

/** A fake ESI that knows Rifter (587, frigate 25) and Merlin (603, frigate 25). */
function setUp() {
  let nowMs = 0;
  const fetchFn = vi.fn<typeof fetch>((input) => {
    const id = (input as string).slice(ESI_TYPES_URL.length, -1);
    return Promise.resolve(
      id === "587" || id === "603"
        ? Response.json({ group_id: 25, name: "A frigate" })
        : new Response("not found", { status: 404 }),
    );
  });
  const client = new EsiShipGroupsClient(fetchFn, () => new Date(nowMs));
  return {
    client,
    fetchFn,
    pass: (ms: number) => {
      nowMs += ms;
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiShipGroupsClient", () => {
  it("asks once for each type and remembers the answer, also an unknown one", async () => {
    const { client, fetchFn } = setUp();

    expect(await client.resolveShipGroups([587, 603, 587, 1])).toEqual(
      new Map([
        [587, 25],
        [603, 25],
      ]),
    );
    expect(await client.resolveShipGroups([587, 1])).toEqual(new Map([[587, 25]]));
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("asks for at most 10 types at a time", async () => {
    const waiting: (() => void)[] = [];
    const fetchFn = vi.fn<typeof fetch>(
      () =>
        new Promise((resolve) => {
          waiting.push(() => {
            resolve(Response.json({ group_id: 25 }));
          });
        }),
    );
    const ids = Array.from({ length: 25 }, (_, i) => i + 1);
    const result = new EsiShipGroupsClient(fetchFn).resolveShipGroups(ids);

    for (const asked of [10, 20, 25]) {
      await vi.waitFor(() => {
        expect(fetchFn).toHaveBeenCalledTimes(asked);
      });
      expect(waiting.length).toBeLessThanOrEqual(10);
      for (const answer of waiting.splice(0)) answer();
    }

    expect((await result).size).toBe(25);
  });

  it("leaves a failed type out and leaves ESI alone for a minute", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { client, fetchFn, pass } = setUp();
    fetchFn.mockRejectedValueOnce(new Error("no network"));

    expect(await client.resolveShipGroups([587])).toEqual(new Map());
    expect(await client.resolveShipGroups([587])).toEqual(new Map());
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);

    pass(ESI_TYPES_RETRY_MS);
    expect(await client.resolveShipGroups([587])).toEqual(new Map([[587, 25]]));
  });
});
