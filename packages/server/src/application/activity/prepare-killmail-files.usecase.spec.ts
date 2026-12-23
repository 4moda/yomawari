import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { expect, it, vi } from "vitest";
import { PrepareKillmailFiles } from "./prepare-killmail-files.usecase";

it("enriches the victim and attackers, retaining their IDs when a lookup fails", async () => {
  const victim = {
    characterId: 10,
    corporationId: 20,
    allianceId: 30,
    shipTypeId: 40,
    shipGroupId: null,
  };
  const kill = createKillmail({
    id: 1,
    occurredAt: new Date(0),
    systemId: 30_000_001,
    totalValue: 0,
    victim,
    attackers: [{ ...victim, characterId: 11, shipTypeId: null }],
  });
  const names = {
    resolveNames: vi.fn().mockResolvedValue(
      new Map([
        [11, "Attacker"],
        [40, "Ship"],
      ]),
    ),
  };
  const tickers = {
    knownTickers: vi.fn(),
    loadTickers: vi.fn().mockRejectedValue(new Error("ESI unavailable")),
  };
  const groups = new Map([[40, 50]]);
  const prepare = new PrepareKillmailFiles(names, tickers, groups);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const entries = await prepare.execute([{ kill, publishedMs: 1000, sequence: 9 }]).finally(() => {
    const calls = [...warn.mock.calls];
    warn.mockRestore();
    expect(calls).toEqual([[{ event: "feed_enrichment_failed", lookup: "tickers" }]]);
  });
  expect(names.resolveNames).toHaveBeenCalledWith([10, 11, 20, 30, 40], expect.any(AbortSignal));
  expect(tickers.loadTickers).toHaveBeenCalledWith([20], [30], expect.any(AbortSignal));
  expect(entries).toEqual([
    {
      killmail: {
        ...kill,
        occurredAt: new Date(0).toISOString(),
        sequence: 9,
        publishedAt: new Date(1000).toISOString(),
        victim: { ...kill.victim, shipGroupId: 50 },
        attackers: kill.attackers,
      },
      names: { 11: "Attacker", 40: "Ship" },
      tickers: {},
    },
  ]);
});
