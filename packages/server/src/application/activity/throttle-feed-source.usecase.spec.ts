import { describe, expect, it, vi } from "vitest";
import type { FeedReadBudget, FeedReadBudgetState } from "./feed-read-budget.port";
import { FeedSourceError } from "./killmail-feed.port";
import { ThrottleFeedSource } from "./throttle-feed-source.usecase";

function setup() {
  let saved: FeedReadBudgetState | null = null;
  let now = Date.parse("2026-01-01T00:00:00Z");
  const save = vi.fn((state: FeedReadBudgetState) => {
    saved = state;
    return Promise.resolve();
  });
  const budget: FeedReadBudget = { load: () => Promise.resolve(saved), save };
  const source = {
    readSequence: vi.fn(() => Promise.resolve(123)),
    readFile: vi.fn(() => Promise.resolve("missing" as const)),
  };
  return {
    budget,
    save,
    source,
    reader: () => new ThrottleFeedSource(source, budget, () => now),
    advance: (ms: number) => (now += ms),
  };
}

describe("persistent Feed read budget", () => {
  it("saves once per read and preserves spacing and sequence across fresh readers", async () => {
    const { save, reader, source, advance } = setup();
    await expect(reader().readSequence()).resolves.toBe(123);
    expect(save).toHaveBeenCalledTimes(1);
    await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
    advance(500);
    await expect(reader().readFile(123)).resolves.toBe("missing");
    expect(source.readFile).toHaveBeenCalledTimes(1);
    advance(60_000);
    await expect(reader().readSequence()).rejects.toHaveProperty("retryAtMs");
    expect(source.readSequence).toHaveBeenCalledTimes(1);
  });

  it("keeps six 404s per minute and a six-second gap across invocations", async () => {
    const { reader, source, advance } = setup();
    for (let i = 0; i < 6; i += 1) {
      await expect(reader().readFile(123)).resolves.toBe("missing");
      await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
      advance(6_000);
    }
    await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
    expect(source.readFile).toHaveBeenCalledTimes(6);
    advance(24_000);
    await expect(reader().readFile(123)).resolves.toBe("missing");
  });

  it("persists the Retry-After floor before returning a rateLimited error", async () => {
    const { reader, source, advance } = setup();
    source.readFile.mockRejectedValueOnce(new FeedSourceError("blocked", "rateLimited", 7_200_000));
    await expect(reader().readFile(123)).rejects.toMatchObject({ kind: "rateLimited" });
    advance(7_199_999);
    await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
    expect(source.readFile).toHaveBeenCalledTimes(1);
    advance(1);
    await expect(reader().readFile(123)).resolves.toBe("missing");
  });

  it.each([
    { label: "missing Retry-After", retryAfterMs: 0, waitMs: 5 * 60_000 },
    { label: "over-cap Retry-After", retryAfterMs: 9_999_999_000, waitMs: 24 * 60 * 60_000 },
  ])("clamps $label across fresh readers", async ({ retryAfterMs, waitMs }) => {
    const { reader, source, advance } = setup();
    source.readFile.mockRejectedValueOnce(
      new FeedSourceError("blocked", "rateLimited", retryAfterMs),
    );
    await expect(reader().readFile(123)).rejects.toMatchObject({ kind: "rateLimited" });
    advance(waitMs - 1);
    await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
    expect(source.readFile).toHaveBeenCalledTimes(1);
    advance(1);
    await expect(reader().readFile(123)).resolves.toBe("missing");
  });

  it("preserves a previously saved deadline and continues the backoff series", async () => {
    const { reader, source, budget, advance } = setup();
    const base = Date.parse("2026-01-01T00:00:00Z");
    await budget.save({
      lastRequestMs: base - 2 * 60 * 60_000,
      sequenceAskedMs: 0,
      missesMs: [],
      blockedUntilMs: base + 3 * 60 * 60_000,
      consecutiveRateLimits: 1,
    });
    advance(3 * 60 * 60_000 - 1);
    await expect(reader().readFile(123)).rejects.toHaveProperty("rateLimitBackoff", true);
    expect(source.readFile).not.toHaveBeenCalled();
    advance(1);
    source.readFile.mockRejectedValueOnce(new FeedSourceError("blocked", "rateLimited", 0));
    await expect(reader().readFile(123)).rejects.toMatchObject({ kind: "rateLimited" });
    expect(await budget.load()).toMatchObject({
      blockedUntilMs: base + (3 * 60 + 10) * 60_000,
      consecutiveRateLimits: 2,
    });
    advance(10 * 60_000);
    await expect(reader().readFile(123)).resolves.toBe("missing");
    expect((await budget.load())?.consecutiveRateLimits).toBe(0);
  });

  it("records a missing head-info response in the miss budget", async () => {
    const { reader, source, budget, advance } = setup();
    source.readSequence.mockRejectedValueOnce(new FeedSourceError("missing", "missing"));
    await expect(reader().readSequence()).rejects.toMatchObject({ kind: "missing" });
    expect((await budget.load())?.missesMs).toHaveLength(1);
    advance(5_999);
    await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
    advance(1);
    await expect(reader().readFile(123)).resolves.toBe("missing");
  });

  it.each([
    ["a failed", new FeedSourceError("no answer", "failed")],
    ["an unexpected", new Error("not JSON")],
  ])("reads again in the next run after %s read", async (_, error) => {
    const { reader, source, advance } = setup();
    source.readFile.mockRejectedValueOnce(error);
    await expect(reader().readFile(123)).rejects.toBe(error);
    await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
    advance(60_000);
    await expect(reader().readFile(123)).resolves.toBe("missing");
    expect(source.readFile).toHaveBeenCalledTimes(2);
  });

  it("waits five minutes to ask for the sequence again after a failure", async () => {
    const { reader, source, advance } = setup();
    source.readSequence.mockRejectedValueOnce(new FeedSourceError("no answer", "failed"));
    await expect(reader().readSequence()).rejects.toMatchObject({ kind: "failed" });
    advance(5 * 60_000 - 1);
    await expect(reader().readSequence()).rejects.toHaveProperty("retryAtMs");
    advance(1);
    await expect(reader().readSequence()).resolves.toBe(123);
  });

  it("reads again in the next run when the result could not be saved", async () => {
    const { reader, source, save, advance } = setup();
    save.mockRejectedValueOnce(new Error("unavailable"));
    await expect(reader().readFile(123)).rejects.toThrow("unavailable");
    advance(60_000);
    await expect(reader().readFile(123)).resolves.toBe("missing");
    expect(source.readFile).toHaveBeenCalledTimes(2);
  });

  it("starts the block from the next answer when the first one could not be saved", async () => {
    const { reader, source, save, advance } = setup();
    source.readFile
      .mockRejectedValueOnce(new FeedSourceError("blocked", "rateLimited", 7_200_000))
      .mockRejectedValueOnce(new FeedSourceError("blocked", "rateLimited", 7_140_000));
    save.mockRejectedValueOnce(new Error("unavailable"));
    await expect(reader().readFile(123)).rejects.toThrow("unavailable");
    advance(60_000);
    await expect(reader().readFile(123)).rejects.toMatchObject({ kind: "rateLimited" });
    advance(7_139_999);
    await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
    expect(source.readFile).toHaveBeenCalledTimes(2);
  });

  it("does not ask upstream when the saved budget cannot be read", async () => {
    const { reader, source, budget } = setup();
    vi.spyOn(budget, "load").mockRejectedValueOnce(new Error("unavailable"));
    await expect(reader().readSequence()).rejects.toThrow("unavailable");
    expect(source.readSequence).not.toHaveBeenCalled();
  });
});

it("keeps reading the newest file every minute for longer than an hour", async () => {
  const { reader, source, advance } = setup();
  for (let i = 0; i < 90; i += 1) {
    await expect(reader().readFile(123)).resolves.toBe("missing");
    advance(60_000);
  }
  expect(source.readFile).toHaveBeenCalledTimes(90);
});
