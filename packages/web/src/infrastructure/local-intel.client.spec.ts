import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { describe, expect, it, vi } from "vitest";
import { resolveCharacterNames } from "./character-names.client";
import { LocalIntelClient } from "./local-intel.client";
import { LocalStandingClient } from "./local-standing.client";

vi.mock("./universe-file.client", () => ({
  UniverseFileClient: class {
    load() {
      return Promise.resolve({ systems: [{ id: 123, name: "Example" }] });
    }
  },
}));
vi.mock("./ship-file.client", () => ({ loadShips: () => Promise.resolve([]) }));
vi.mock("./character-names.client", () => ({
  resolveCharacterNames: vi.fn(() => Promise.resolve(new Map())),
}));

describe("LocalIntelClient", () => {
  it("keeps reports with their owner and rejects another login", async () => {
    let current = 1;
    const client = new LocalIntelClient(() => current);
    await client.ingest(1, [
      {
        kind: "chat",
        characterId: 1,
        channel: "Intel",
        speaker: "Speaker",
        text: "Example +2",
        timestamp: new Date().toISOString(),
      },
    ]);
    expect((await client.reports(1, 10)).reports).toHaveLength(1);
    current = 2;
    await expect(client.reports(1, 10)).rejects.toThrow();
    expect((await client.reports(2, 10)).reports).toHaveLength(0);
  });
  it("rejects pending work after switching away and back", async () => {
    let current = 1;
    let finish!: (value: Map<string, never>) => void;
    vi.mocked(resolveCharacterNames).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const client = new LocalIntelClient(() => current);
    const pending = client.ingest(1, [
      {
        kind: "chat",
        characterId: 1,
        channel: "Intel",
        speaker: "Speaker",
        text: "Example Unknown Pilot",
        timestamp: new Date().toISOString(),
      },
    ]);
    await vi.waitFor(() => {
      expect(finish).toBeDefined();
    });
    current = 2;
    client.setSession();
    current = 1;
    client.setSession();
    finish(new Map<string, never>());
    await expect(pending).rejects.toThrow("Intel session changed");
    expect((await client.reports(1, 10)).reports).toHaveLength(0);
  });
  it("classifies affiliated friends and degrades when affiliation is missing", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("contact-lists"))
        return Promise.resolve(Response.json({ contactLists: [] }));
      return Promise.resolve(Response.json({ corporationId: 98000001, allianceId: null }));
    });
    try {
      vi.mocked(resolveCharacterNames).mockResolvedValueOnce(
        new Map([
          [
            "test pilot",
            {
              id: toCharacterId(42),
              name: "Test Pilot",
              corporationId: 98000001,
              allianceId: null,
            },
          ],
        ]),
      );
      const standings = new LocalStandingClient();
      const createdAt = "2026-12-19T00:00:00.000Z";
      standings.setSession(1, createdAt);
      const disconnect = standings.watchSocket()({
        characterId: 1,
        createdAt,
        key: "test",
        expiresAt: Date.now() + 60_000,
      });
      const client = new LocalIntelClient(() => 1, standings);
      await vi.waitFor(() => {
        expect(standings.read(1)?.personalized).toBe(true);
      });
      await client.ingest(1, [
        {
          kind: "chat",
          characterId: 1,
          channel: "Intel",
          speaker: "Speaker",
          text: "Example Test Pilot",
          timestamp: new Date().toISOString(),
        },
      ]);
      const result = await client.reports(1, 10);
      expect(result.personalized).toBe(true);
      expect(result.reports[0]?.pilots[0]).toMatchObject({
        corporationId: 98000001,
        friendly: true,
      });
      disconnect();
      const degraded = await client.reports(1, 10);
      expect(degraded.personalized).toBe(false);
      expect(degraded.reports[0]?.pilots[0]?.friendly).toBe(false);
    } finally {
      fetchMock.mockRestore();
    }
  });
});
