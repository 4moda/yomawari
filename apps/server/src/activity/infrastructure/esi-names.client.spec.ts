import { afterEach, describe, expect, it, vi } from "vitest";
import { ESI_NAMES_URL, EsiNamesClient } from "./esi-names.client";

const rifter = { id: 587, name: "Rifter", category: "inventory_type" };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiNamesClient", () => {
  it("names all ids in one request, each id once", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json([rifter])));

    const names = await new EsiNamesClient(fetchFn).resolveNames([587, 587, 91000001]);

    expect(names).toEqual(new Map([[587, "Rifter"]]));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(ESI_NAMES_URL);
    expect(fetchFn.mock.calls[0]?.[1]?.body).toBe("[587,91000001]");
  });

  it("asks only for names it does not have yet", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json([rifter])));
    const client = new EsiNamesClient(fetchFn);

    await client.resolveNames([587]);

    expect(await client.resolveNames([587])).toEqual(new Map([[587, "Rifter"]]));
    expect(await client.resolveNames([])).toEqual(new Map());
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["ESI refuses", () => Promise.resolve(new Response("{}", { status: 404 }))],
    ["the request fails", () => Promise.reject(new Error("network down"))],
  ])("gives no names when %s", async (_, answer) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(await new EsiNamesClient(answer).resolveNames([587])).toEqual(new Map());
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
