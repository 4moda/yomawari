import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveCharacterNames } from "./character-names.client";
import { LocalIntelClient } from "./local-intel.client";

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
      const client = new LocalIntelClient(() => 1);
      const disconnect = connectPilot(client);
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

const CREATED_AT = "2026-12-19T00:00:00.000Z";
const KEY = "synthetic session A";

function connectPilot(client: LocalIntelClient, expiresAt = Date.now() + 30 * 60_000) {
  client.setSession(CREATED_AT);
  return client.watchSocket()({ characterId: 1, createdAt: CREATED_AT, key: KEY, expiresAt });
}

describe("Intel standing transport", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function transport() {
    const state = { contactsStatus: 200, corporationId: 98000001 };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (url === "/api/v1/characters/1/contact-lists")
        return Promise.resolve(
          Response.json({ contactLists: [] }, { status: state.contactsStatus }),
        );
      if (url === "/api/v1/characters/1")
        return Promise.resolve(
          Response.json({ corporationId: state.corporationId, allianceId: null }),
        );
      return Promise.reject(new Error("Unexpected Intel fetch"));
    });
    return { state, fetchMock };
  }

  it("never polls current; 10-second report cycles keep the five-minute healthy standing refresh", async () => {
    vi.useFakeTimers();
    const { fetchMock } = transport();
    const client = new LocalIntelClient(() => 1);
    const disconnect = connectPilot(client);
    await Promise.all([client.reports(1, 10), client.reports(1, 20)]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (let elapsed = 10_000; elapsed <= 310_000; elapsed += 10_000) {
      vi.advanceTimersByTime(10_000);
      expect((await client.reports(1, 10)).personalized).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2 + (elapsed >= 300_000 ? 2 : 0));
    }
    expect(fetchMock).not.toHaveBeenCalledWith("/api/v1/sessions/current", expect.anything());
    disconnect();
    expect((await client.reports(1, 10)).personalized).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("leaves Intel unpersonalized until an exact verified socket, even after old login proof arrives", async () => {
    const { fetchMock } = transport();
    const client = new LocalIntelClient(() => 1);
    client.setSession(CREATED_AT);
    const obsolete = client.watchSocket();
    client.setSession("other login");
    client.setSession(CREATED_AT);
    obsolete({ characterId: 1, createdAt: CREATED_AT, key: KEY, expiresAt: Date.now() + 60_000 });
    client.watchSocket()({
      characterId: 1,
      createdAt: "other login",
      key: "other login",
      expiresAt: Date.now() + 60_000,
    });
    expect((await client.reports(1, 10)).personalized).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    const disconnect = client.watchSocket()({
      characterId: 1,
      createdAt: CREATED_AT,
      key: KEY,
      expiresAt: Date.now() + 60_000,
    });
    expect((await client.reports(1, 10)).personalized).toBe(true);
    disconnect();
  });

  it("drops the proof at known session expiry even without a socket close callback", async () => {
    vi.useFakeTimers();
    const { fetchMock } = transport();
    const client = new LocalIntelClient(() => 1);
    const proofChange = vi.fn();
    client.subscribeToProof(proofChange);
    connectPilot(client, Date.now() + 20_000);
    expect((await client.reports(1, 10)).personalized).toBe(true);
    vi.advanceTimersByTime(19_999);
    expect((await client.reports(1, 10)).personalized).toBe(true);
    expect(proofChange).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(proofChange).toHaveBeenCalledTimes(2);
    expect((await client.reports(1, 10)).personalized).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries partial standings after 30 seconds rather than each report cycle", async () => {
    vi.useFakeTimers();
    const { state, fetchMock } = transport();
    state.contactsStatus = 503;
    const client = new LocalIntelClient(() => 1);
    const disconnect = connectPilot(client);
    expect((await client.reports(1, 10)).personalized).toBe(false);
    state.contactsStatus = 200;
    vi.advanceTimersByTime(10_000);
    expect((await client.reports(1, 10)).personalized).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(20_000);
    expect((await client.reports(1, 10)).personalized).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    disconnect();
  });

  it("drops a 401-denied proof until the next verified connection", async () => {
    const { state, fetchMock } = transport();
    state.contactsStatus = 401;
    const client = new LocalIntelClient(() => 1);
    connectPilot(client);
    expect((await client.reports(1, 10)).personalized).toBe(false);
    state.contactsStatus = 200;
    expect((await client.reports(1, 10)).personalized).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const disconnect = client.watchSocket()({
      characterId: 1,
      createdAt: CREATED_AT,
      key: KEY,
      expiresAt: Date.now() + 60_000,
    });
    expect((await client.reports(1, 10)).personalized).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    disconnect();
  });

  it("keeps a 403 unpersonalized and retries only the protected reads while the socket remains valid", async () => {
    vi.useFakeTimers();
    const { state, fetchMock } = transport();
    state.contactsStatus = 403;
    const client = new LocalIntelClient(() => 1);
    const disconnect = connectPilot(client);
    expect((await client.reports(1, 10)).personalized).toBe(false);
    state.contactsStatus = 200;
    vi.advanceTimersByTime(29_999);
    expect((await client.reports(1, 10)).personalized).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect((await client.reports(1, 10)).personalized).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock).not.toHaveBeenCalledWith("/api/v1/sessions/current", expect.anything());
    disconnect();
  });

  it("does not use pending standings from an old connection after close and reconnect", async () => {
    const { state, fetchMock } = transport();
    let finish!: (response: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const client = new LocalIntelClient(() => 1);
    const disconnect = connectPilot(client);
    vi.mocked(resolveCharacterNames).mockResolvedValueOnce(
      new Map([
        [
          "test pilot",
          { id: toCharacterId(42), name: "Test Pilot", corporationId: 98000002, allianceId: null },
        ],
      ]),
    );
    await client.ingest(1, [
      {
        kind: "chat",
        characterId: 1,
        channel: "Intel",
        speaker: "Synthetic scout",
        text: "Example Test Pilot",
        timestamp: new Date().toISOString(),
      },
    ]);
    const pending = client.reports(1, 10);
    await vi.waitFor(() => {
      expect(finish).toBeDefined();
    });
    disconnect();
    expect((await client.reports(1, 10)).personalized).toBe(false);
    state.corporationId = 98000002;
    const end = client.watchSocket()({
      characterId: 1,
      createdAt: CREATED_AT,
      key: "new server-verified scopes",
      expiresAt: Date.now() + 60_000,
    });
    disconnect(); // Late cleanup from the former socket cannot revoke the new one.
    expect((await client.reports(1, 10)).reports[0]?.pilots[0]?.friendly).toBe(true);
    finish(Response.json({ corporationId: 98000002, allianceId: null }));
    expect((await pending).personalized).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    end();
  });
});
