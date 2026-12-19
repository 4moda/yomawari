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
      if (url.endsWith("sessions/current"))
        return Promise.resolve(Response.json({ session: standingSession() }));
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
      fetchMock.mockRejectedValue(new Error("unavailable"));
      const degraded = await client.reports(1, 10);
      expect(degraded.personalized).toBe(false);
      expect(degraded.reports[0]?.pilots[0]?.friendly).toBe(false);
    } finally {
      fetchMock.mockRestore();
    }
  });
});

function standingSession() {
  return {
    characterId: 1,
    createdAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2099-01-01T00:00:00.000Z",
    scopes: ["contacts"],
  };
}

describe("Intel standing traffic", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function transport() {
    const state = {
      session: standingSession() as ReturnType<typeof standingSession> | null,
      status: 200,
      contactsStatus: 200,
      corporationId: 98000001,
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("sessions/current"))
        return Promise.resolve(Response.json({ session: state.session }, { status: state.status }));
      if (url.endsWith("contact-lists"))
        return Promise.resolve(
          Response.json({ contactLists: [] }, { status: state.contactsStatus }),
        );
      return Promise.resolve(
        Response.json({ corporationId: state.corporationId, allianceId: null }),
      );
    });
    return {
      state,
      fetchMock,
      profileCalls: () =>
        fetchMock.mock.calls.filter(([url]) => url === "/api/v1/characters/1").length,
    };
  }

  it("reduces six unchanged cycles from 18 HTTP requests to 8 and refreshes after five minutes", async () => {
    vi.useFakeTimers();
    const { state, fetchMock, profileCalls } = transport();
    const client = new LocalIntelClient(() => 1);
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
    await client.ingest(1, [
      {
        kind: "chat",
        characterId: 1,
        channel: "Intel",
        speaker: "Scout",
        text: "Example Test Pilot",
        timestamp: new Date().toISOString(),
      },
    ]);
    expect((await client.reports(1, 10)).reports[0]?.pilots[0]?.friendly).toBe(true);
    fetchMock.mockClear();
    // Start the six-cycle measurement cold, without changing the local reports.
    vi.advanceTimersByTime(300_000);
    for (let i = 0; i < 6; i++) {
      expect((await client.reports(1, 10)).personalized).toBe(true);
      vi.advanceTimersByTime(10_000);
    }
    expect(fetchMock).toHaveBeenCalledTimes(8); // Six auth validations, one profile + one contacts.
    expect(profileCalls()).toBe(1);
    state.corporationId = 98000002;
    vi.advanceTimersByTime(240_000);
    expect((await client.reports(1, 20)).reports[0]?.pilots[0]?.friendly).toBe(false);
    expect(profileCalls()).toBe(2);
  });

  it("coalesces concurrent reports but never skips subsequent session validation", async () => {
    const { fetchMock } = transport();
    const client = new LocalIntelClient(() => 1);
    await Promise.all([client.reports(1, 10), client.reports(1, 20), client.reports(1, 30)]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await client.reports(1, 10);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each(["logout", "expired", "denied", "other character"])(
    "discards warm standings immediately on %s",
    async (failure) => {
      const { state, profileCalls } = transport();
      const client = new LocalIntelClient(() => 1);
      await client.reports(1, 10);
      if (failure === "logout") state.session = null;
      if (failure === "expired")
        state.session = { ...standingSession(), expiresAt: "2000-01-01T00:00:00.000Z" };
      if (failure === "denied") state.status = 403;
      if (failure === "other character") state.session = { ...standingSession(), characterId: 2 };
      expect((await client.reports(1, 10)).personalized).toBe(false);
      expect(profileCalls()).toBe(1);
      state.session = standingSession();
      state.status = 200;
      expect((await client.reports(1, 10)).personalized).toBe(true);
      expect(profileCalls()).toBe(2);
    },
  );

  it("invalidates same-character re-login, changed scopes and explicit session reset", async () => {
    const { state, profileCalls } = transport();
    const client = new LocalIntelClient(() => 1);
    await client.reports(1, 10);
    state.session = { ...standingSession(), createdAt: "2026-12-02T00:00:00.000Z" };
    await client.reports(1, 10);
    state.session = { ...state.session, scopes: [] };
    await client.reports(1, 10);
    client.setSession();
    await client.reports(1, 10);
    expect(profileCalls()).toBe(4);
  });

  it("retries partial standings after 30 seconds rather than each report cycle", async () => {
    vi.useFakeTimers();
    const { state, profileCalls } = transport();
    state.contactsStatus = 503;
    const client = new LocalIntelClient(() => 1);
    expect((await client.reports(1, 10)).personalized).toBe(false);
    state.contactsStatus = 200;
    vi.advanceTimersByTime(10_000);
    expect((await client.reports(1, 10)).personalized).toBe(false);
    expect(profileCalls()).toBe(1);
    vi.advanceTimersByTime(20_000);
    expect((await client.reports(1, 10)).personalized).toBe(true);
    expect(profileCalls()).toBe(2);
  });

  it("does not let old pending work populate the next login cache", async () => {
    const { fetchMock, profileCalls } = transport();
    const normal = fetchMock.getMockImplementation();
    if (!normal) throw new Error("Expected mock transport");
    let finish!: (response: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const client = new LocalIntelClient(() => 1);
    const pending = client.reports(1, 10);
    await vi.waitFor(() => {
      expect(finish).toBeDefined();
    });
    const rejected = expect(pending).rejects.toThrow("Intel session changed");
    client.setSession();
    fetchMock.mockImplementation(normal);
    await client.reports(1, 10);
    finish(Response.json({ session: standingSession() }));
    await rejected;
    await client.reports(1, 10);
    expect(profileCalls()).toBe(1);
  });
});
