import { afterEach, describe, expect, it, vi } from "vitest";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";
import { ESI_NAMES_MAX_REFUSALS, ESI_NAMES_URL, EsiNamesClient } from "./esi-names.client";

const rifter = { id: 587, name: "Rifter", category: "inventory_type" };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiNamesClient", () => {
  it("names all ids in one request, each id once", async () => {
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json([rifter])));

    const names = await new EsiNamesClient(fetchFn).resolveNames([587, 587, 91000001]);

    expect(names).toEqual(new Map([[587, "Rifter"]]));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(ESI_NAMES_URL);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe("[587,91000001]");
    expect(timeoutSpy).toHaveBeenCalledExactlyOnceWith(ESI_TIMEOUT_MS);
    expect(init?.signal).toBe(timeoutController.signal);
    const headers = new Headers(init?.headers);
    expect(headers.get("Accept")).toBe("application/json");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("User-Agent")).toBe(ESI_USER_AGENT);
    expect(headers.has("authorization")).toBe(false);
  });

  it("asks only for names it does not have yet", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json([rifter])));
    const client = new EsiNamesClient(fetchFn);

    await client.resolveNames([587]);

    expect(await client.resolveNames([587])).toEqual(new Map([[587, "Rifter"]]));
    expect(await client.resolveNames([])).toEqual(new Map());
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("splits a refused batch to name the rest, and remembers the unknown id", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // Knows every id but 1.
    const fetchFn = vi.fn<typeof fetch>((_, init) => {
      const ids = JSON.parse(init?.body as string) as number[];
      return Promise.resolve(
        ids.includes(1)
          ? new Response("{}", { status: 404 })
          : Response.json(ids.map((id) => ({ id, name: `#${String(id)}` }))),
      );
    });
    const client = new EsiNamesClient(fetchFn);
    const ids = [10, 11, 1, 12, 13];
    const named = new Map([10, 11, 12, 13].map((id) => [id, `#${String(id)}`]));

    expect(await client.resolveNames(ids)).toEqual(named);
    const calls = fetchFn.mock.calls.length;

    expect(await client.resolveNames(ids)).toEqual(named);
    expect(fetchFn).toHaveBeenCalledTimes(calls);
  });

  it("returns completed names if the deadline interrupts the rest of a split batch", async () => {
    const controller = new AbortController();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("unknown id", { status: 404 }))
      .mockResolvedValueOnce(Response.json([rifter]))
      .mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => {
                reject(new Error("lookup cancelled"));
              },
              { once: true },
            );
          }),
      )
      .mockResolvedValueOnce(Response.json([{ id: 2, name: "Another type" }]));
    const client = new EsiNamesClient(fetchFn);
    const partial = client.resolveNames([587, 2], controller.signal);
    try {
      await vi.waitFor(() => {
        expect(fetchFn).toHaveBeenCalledTimes(3);
      });
    } finally {
      controller.abort();
    }

    expect(await partial).toEqual(new Map([[587, "Rifter"]]));
    expect(fetchFn.mock.calls[2]?.[1]?.signal?.aborted).toBe(true);
    expect(await client.resolveNames([587, 2])).toEqual(
      new Map([
        [587, "Rifter"],
        [2, "Another type"],
      ]),
    );
    expect(fetchFn.mock.calls[3]?.[1]?.body).toBe("[2]");
  });

  it("stops splitting after too many refusals", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response("{}", { status: 404 })));
    const ids = Array.from({ length: 500 }, (_, i) => i + 1);

    expect(await new EsiNamesClient(fetchFn).resolveNames(ids)).toEqual(new Map());
    expect(fetchFn).toHaveBeenCalledTimes(ESI_NAMES_MAX_REFUSALS);
  });

  it.each([
    ["ESI fails", () => Promise.resolve(new Response("{}", { status: 502 }))],
    ["the request fails", () => Promise.reject(new Error("network down"))],
  ])("gives no names when %s", async (_, answer) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(await new EsiNamesClient(answer).resolveNames([587])).toEqual(new Map());
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("makes one request for calls that overlap", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json([{ id: 587, name: "Rifter" }])),
    );
    const client = new EsiNamesClient(fetchFn);

    const both = await Promise.all([client.resolveNames([587]), client.resolveNames([587])]);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(both.map((names) => names.get(587))).toEqual(["Rifter", "Rifter"]);
  });

  it.each([420, 429])("asks nothing for a while after %i", async (status) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let now = 1_000_000;
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("slow down", { status, headers: { "retry-after": "30" } })),
    );
    const client = new EsiNamesClient(fetchFn, () => now);

    await client.resolveNames([1]);
    now += 29_000;
    await client.resolveNames([1]);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    now += 1_000;
    await client.resolveNames([1]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
