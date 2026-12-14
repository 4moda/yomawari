import type { IntelReportsResponse } from "@yomawari/shared/intel";
import { describe, expect, it, vi } from "vitest";
import { IntelApiClient } from "./intel-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const sample: IntelReportsResponse = {
  reports: [
    {
      systemId: 30000142,
      gateSystemId: null,
      reportedAt: "2026-12-14T09:00:00.000Z",
      status: "notVisible",
      pilots: [
        {
          characterId: 90000001,
          name: "Some Pilot",
          corporationId: 98000001,
          corporationName: "Some Corporation",
          allianceId: null,
          allianceName: null,
          ticker: null,
          friendly: false,
        },
      ],
      ships: [{ shipTypeId: 22456, shipGroupId: 541, shipName: "Sabre", count: 1 }],
      count: 2,
      notes: ["camp"],
    },
  ],
  personalized: true,
  observedAt: "2026-12-14T09:01:00.000Z",
};

describe("IntelApiClient", () => {
  it("reads the reports of the minutes asked for", async () => {
    const fetchFn = answering(200, sample);

    const result = await new IntelApiClient(fetchFn).reports(15);

    expect(result).toEqual({ kind: "ok", value: sample });
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/intel/reports?minutes=15");
  });

  it("passes the server's error on", async () => {
    const fetchFn = answering(401, { error: { code: "unauthorized", message: "no session" } });

    expect(await new IntelApiClient(fetchFn).reports(10)).toEqual({
      kind: "error",
      code: "unauthorized",
    });
  });

  it("fails on another shape, a bad status or no answer", async () => {
    const internal = { kind: "error", code: "internal" };

    expect(await new IntelApiClient(answering(200, { reports: 1 })).reports(10)).toEqual(internal);
    expect(await new IntelApiClient(answering(500, sample)).reports(10)).toEqual(internal);
    const down = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("down")));
    expect(await new IntelApiClient(down).reports(10)).toEqual(internal);
  });
});
