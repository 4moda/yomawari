import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ESI_AFFILIATION_PAUSE_MS,
  ESI_AFFILIATION_TTL_MS,
  ESI_AFFILIATION_URL,
  EsiAffiliationClient,
} from "./esi-affiliation.client";

function setup() {
  const clock = { now: 0 };
  const fetchFn = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    expect(url).toBe(ESI_AFFILIATION_URL);
    const ids = JSON.parse(init?.body as string) as number[];
    return Promise.resolve(
      Response.json(
        ids.map((id) => ({
          character_id: id,
          corporation_id: id + 100,
          ...(id === 2 && { alliance_id: 900 }),
        })),
      ),
    );
  });
  return { client: new EsiAffiliationClient(fetchFn, () => clock.now), fetchFn, clock };
}

describe("EsiAffiliationClient", () => {
  afterEach(() => vi.restoreAllMocks());

  it("gives corporations and alliances, and asks again only after an hour", async () => {
    const { client, fetchFn, clock } = setup();

    const first = await client.affiliationsOf([1, 2]);
    await client.affiliationsOf([1, 2]);

    expect([...first]).toEqual([
      [1, { corporationId: 101, allianceId: null }],
      [2, { corporationId: 102, allianceId: 900 }],
    ]);
    expect(fetchFn).toHaveBeenCalledOnce();
    clock.now = ESI_AFFILIATION_TTL_MS;
    await client.affiliationsOf([1]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("leaves out what it cannot get, and pauses", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { client, fetchFn, clock } = setup();
    fetchFn.mockResolvedValueOnce(new Response("", { status: 502 }));

    expect((await client.affiliationsOf([1])).size).toBe(0);
    await client.affiliationsOf([1]);
    expect(fetchFn).toHaveBeenCalledOnce();
    clock.now = ESI_AFFILIATION_PAUSE_MS;
    expect((await client.affiliationsOf([1])).size).toBe(1);
  });
});
