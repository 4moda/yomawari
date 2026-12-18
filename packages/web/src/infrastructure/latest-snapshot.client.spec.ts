import { describe, expect, it, vi } from "vitest";
import { loadLatestSnapshot } from "./latest-snapshot.client";

const timestamp = "2026-01-01T00:00:00.000Z";
const participant = {
  characterId: 123,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

function entry(id: number, systemId: number, occurredAt: string, cursor: number) {
  return {
    id,
    systemId,
    occurredAt,
    cursor,
    sequence: 1,
    totalValue: 10,
    victim: participant,
    attackers: [participant],
  };
}

function file(killmails: unknown) {
  return {
    v: 1,
    generatedAt: timestamp,
    names: { 123: "Fixture private name" },
    tickers: {},
    coverage: { since: timestamp, collectingSince: timestamp, caughtUp: true, gaps: [] },
    killmails,
  };
}

describe("local latest snapshot reader", () => {
  it("does one fixed same-origin request and projects only newest unique system/time rows", async () => {
    const newer = "2026-01-01T00:00:01.000Z";
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json(
          file([entry(1, 10, timestamp, 1), entry(2, 20, timestamp, 2), entry(1, 11, newer, 3)]),
        ),
      );
    expect(await loadLatestSnapshot(new AbortController().signal, fetchFn)).toEqual([
      { id: 1, systemId: 11, occurredAt: newer },
      { id: 2, systemId: 20, occurredAt: timestamp },
    ]);
    expect(fetchFn).toHaveBeenCalledOnce();
    const [path, options] = fetchFn.mock.calls[0] ?? [];
    expect(path).toBe("/killmails/v1/latest.json");
    expect(options).toMatchObject({
      cache: "no-store",
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
    });
    expect(options?.signal).toBeInstanceOf(AbortSignal);
  });

  it("does not retry for an unauthorized or malformed snapshot", async () => {
    for (const response of [
      new Response(null, { status: 403 }),
      Response.json(file([{ id: 1 }])),
    ]) {
      const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(response);
      expect(await loadLatestSnapshot(new AbortController().signal, fetchFn)).toBeNull();
      expect(fetchFn).toHaveBeenCalledOnce();
    }
  });
});
