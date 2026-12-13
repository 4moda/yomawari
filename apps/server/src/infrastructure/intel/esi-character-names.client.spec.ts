import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ESI_IDS_BATCH_SIZE,
  ESI_IDS_BUDGET_MS,
  ESI_IDS_CACHE_MAX,
  ESI_IDS_PAUSE_MS,
  ESI_IDS_URL,
  EsiCharacterNamesClient,
} from "./esi-character-names.client";

// Every name here is made up.
const KNOWN = new Map([
  ["some pilot", { id: 90000001, name: "Some Pilot" }],
  ["other one", { id: 90000002, name: "Other One" }],
]);

function setup() {
  const clock = { now: 0 };
  const asked: string[][] = [];
  const answer = (batch: string[]) =>
    Response.json({
      characters: batch.flatMap((phrase) => KNOWN.get(phrase.toLowerCase()) ?? []),
    });
  const fetchFn = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    expect(url).toBe(ESI_IDS_URL);
    const batch = JSON.parse(init?.body as string) as string[];
    asked.push(batch);
    return Promise.resolve(answer(batch));
  });
  const client = new EsiCharacterNamesClient(fetchFn, () => clock.now);
  return { client, fetchFn, asked, clock, answer };
}

const phrases = (count: number) => Array.from({ length: count }, (_, i) => `word${String(i)}`);

describe("EsiCharacterNamesClient", () => {
  afterEach(() => vi.restoreAllMocks());

  it("gives the characters, and does not ask again for a hit or a miss", async () => {
    const { client, asked } = setup();

    const first = await client.resolveCharacters(["some pilot", "Some Pilot", "no such"]);
    const again = await client.resolveCharacters(["SOME PILOT", "no such", "Other One"]);

    expect([...first]).toEqual([["some pilot", { id: 90000001, name: "Some Pilot" }]]);
    expect([...again.keys()]).toEqual(["some pilot", "other one"]);
    expect(asked).toEqual([["Some Pilot", "no such"], ["Other One"]]);
  });

  it("asks in batches, and not for phrases too long to be names", async () => {
    const { client, asked } = setup();

    await client.resolveCharacters([...phrases(ESI_IDS_BATCH_SIZE + 1), "x".repeat(38)]);

    expect(asked.map((batch) => batch.length)).toEqual([ESI_IDS_BATCH_SIZE, 1]);
  });

  it("asks once for a phrase wanted by calls at the same time", async () => {
    const { client, asked } = setup();

    const [a, b] = await Promise.all([
      client.resolveCharacters(["some pilot"]),
      client.resolveCharacters(["some pilot"]),
    ]);

    expect(asked).toHaveLength(1);
    expect(a.has("some pilot")).toBe(true);
    expect(b.has("some pilot")).toBe(true);
  });

  it("pauses after a failure, keeping what it knows, and logs no phrase", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { client, fetchFn, clock } = setup();
    await client.resolveCharacters(["some pilot"]);

    fetchFn.mockRejectedValueOnce(new Error("secret words"));
    const failed = await client.resolveCharacters(["some pilot", "other one"]);
    await client.resolveCharacters(["other one"]);

    expect([...failed.keys()]).toEqual(["some pilot"]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/other|secret/);
    clock.now = ESI_IDS_PAUSE_MS;
    expect((await client.resolveCharacters(["other one"])).has("other one")).toBe(true);
  });

  it("waits as long as ESI says", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { client, fetchFn, clock } = setup();
    fetchFn.mockResolvedValueOnce(
      new Response("", { status: 429, headers: { "retry-after": "120" } }),
    );
    await client.resolveCharacters(["some pilot"]);

    clock.now = 119_000;
    await client.resolveCharacters(["some pilot"]);
    expect(fetchFn).toHaveBeenCalledOnce();
    clock.now = 120_000;
    await client.resolveCharacters(["some pilot"]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("keeps a call's hits when the cache is forgotten meanwhile", async () => {
    const { client } = setup();
    await client.resolveCharacters(["some pilot"]);

    // More phrases than the cache holds.
    const found = await client.resolveCharacters([
      "some pilot",
      "other one",
      ...phrases(ESI_IDS_CACHE_MAX + ESI_IDS_BATCH_SIZE),
    ]);

    expect([...found.keys()]).toEqual(["some pilot", "other one"]);
  });

  it("starts no more requests when a call has taken too long", async () => {
    const { client, fetchFn, clock, answer } = setup();
    fetchFn.mockImplementation((_, init) => {
      clock.now += ESI_IDS_BUDGET_MS;
      return Promise.resolve(answer(JSON.parse(init?.body as string) as string[]));
    });

    await client.resolveCharacters(phrases(ESI_IDS_BATCH_SIZE * 2));

    expect(fetchFn).toHaveBeenCalledOnce();
  });
});
