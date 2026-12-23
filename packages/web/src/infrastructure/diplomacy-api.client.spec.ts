import { describe, expect, it, vi } from "vitest";
import { DiplomacyApiClient } from "./diplomacy-api.client";

describe("DiplomacyApiClient", () => {
  it("resolves sovereignty from contacts and reads alliance names", async () => {
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("sessions/current"))
        return Promise.resolve(Response.json({ session: { characterId: 200 } }));
      if (url.endsWith("contact-lists"))
        return Promise.resolve(
          Response.json({
            contactLists: [
              {
                source: "character",
                entries: [{ targetKind: "alliance", targetId: 99000001, standing: -10 }],
              },
            ],
          }),
        );
      if (url.endsWith("/characters/200"))
        return Promise.resolve(Response.json({ corporationId: 98000002, allianceId: null }));
      if (url.includes("alliances?"))
        return Promise.resolve(
          Response.json({ alliances: [{ id: 99000001, name: "Alliance", ticker: "AL" }] }),
        );
      return Promise.resolve(
        Response.json({
          formatVersion: 1,
          sovereignties: [
            { systemId: 30004759, allianceId: 99000001, corporationId: null, factionId: null },
            { systemId: 30004760, allianceId: 99000001, corporationId: null, factionId: null },
          ],
        }),
      );
    });
    const client = new DiplomacyApiClient(fetchFn);
    expect(await client.sovereignty()).toEqual({
      kind: "ok",
      value: {
        systems: [
          { systemId: 30004759, relation: "hostile" },
          { systemId: 30004760, relation: "hostile" },
        ],
        personalized: true,
      },
    });
    expect(await client.holder(30004759)).toEqual({
      kind: "ok",
      value: { holder: { allianceId: 99000001, name: "Alliance", ticker: "AL" } },
    });
    // Another system of the same alliance needs no request.
    const requests = fetchFn.mock.calls.length;
    expect(await client.holder(30004760)).toMatchObject({ value: { holder: { ticker: "AL" } } });
    expect(fetchFn).toHaveBeenCalledTimes(requests);
    expect(fetchFn.mock.calls.filter(([url]) => url === "/data/sovereignty.json")).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledWith("/api/v1/alliances?id=99000001");
  });
  it.each([{ formatVersion: 1 }, { formatVersion: 2, sovereignties: [] }])(
    "reports a file of another shape: %j",
    async (file) => {
      const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(file)));
      expect(await new DiplomacyApiClient(fetchFn).holder(30004759)).toEqual({
        kind: "error",
        code: "unavailable",
      });
    },
  );
});
