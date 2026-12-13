import { describe, expect, it, vi } from "vitest";
import { IngestApiClient } from "./ingest-api.client";

const answer = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

const event = {
  kind: "chat",
  channel: "North Intel",
  timestamp: "2026-12-14T03:04:05Z",
  speaker: "Some Pilot",
  text: "made up",
  characterId: 91000001,
} as const;

describe("IngestApiClient", () => {
  it("posts the lines and reads the counts", async () => {
    const counts = { accepted: 1, duplicates: 0, ignored: 0 };
    const fetchFn = answer(counts);

    await expect(new IngestApiClient(fetchFn).post([event])).resolves.toEqual({
      kind: "ok",
      value: counts,
    });
    expect(fetchFn).toHaveBeenCalledWith("/api/ingest/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events: [event] }),
    });
  });

  it("gives the server's error code, and internal for anything else", async () => {
    const unauthorized = answer({ error: { code: "unauthorized", message: "Login" } }, 401);
    await expect(new IngestApiClient(unauthorized).post([])).resolves.toEqual({
      kind: "error",
      code: "unauthorized",
    });
    await expect(new IngestApiClient(answer({ nonsense: 1 })).post([])).resolves.toEqual({
      kind: "error",
      code: "internal",
    });
    const down = vi.fn<typeof fetch>(() => Promise.reject(new Error("down")));
    await expect(new IngestApiClient(down).post([])).resolves.toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
