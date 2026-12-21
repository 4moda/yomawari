import { describe, expect, it, vi } from "vitest";
import { type FeedReadBudget, type VersionedFeedReadBudget } from "./feed-read-budget.port";
import { FeedSourceError } from "./killmail-feed.port";
import { ThrottleFeedSource } from "./throttle-feed-source.usecase";

function setup() {
  let saved: VersionedFeedReadBudget | null = null;
  let revision = 0;
  let now = Date.parse("2026-01-01T00:00:00Z");
  const budget: FeedReadBudget = {
    load: () => Promise.resolve(saved),
    compareAndSet: (expected, replacement) => {
      if ((saved?.revision ?? null) !== expected) return Promise.resolve(false);
      saved = replacement;
      return Promise.resolve(true);
    },
  };
  const source = {
    readSequence: vi.fn(() => Promise.resolve(123)),
    readFile: vi.fn(() => Promise.resolve("missing" as const)),
  };
  return {
    budget,
    source,
    reader: () =>
      new ThrottleFeedSource(
        source,
        budget,
        () => String(++revision),
        () => now,
      ),
    advance: (ms: number) => (now += ms),
  };
}

describe("persistent Feed read budget", () => {
  it("claims one read under overlap, then preserves spacing and sequence across fresh readers", async () => {
    const { reader, source, advance } = setup();
    const parallel = await Promise.allSettled([reader().readSequence(), reader().readSequence()]);
    expect(parallel.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(source.readSequence).toHaveBeenCalledTimes(1);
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

  it.each([403, 429])(
    "persists the %i Retry-After floor before returning the error",
    async (status) => {
      const { reader, source, advance } = setup();
      source.readFile.mockRejectedValueOnce(new FeedSourceError("blocked", status, 7_200));
      await expect(reader().readFile(123)).rejects.toHaveProperty("status", status);
      advance(7_199_999);
      await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
      expect(source.readFile).toHaveBeenCalledTimes(1);
      advance(1);
      await expect(reader().readFile(123)).resolves.toBe("missing");
    },
  );

  it("leaves the durable claim fenced when a crash loses the response bookkeeping", async () => {
    const { reader, source, budget, advance } = setup();
    const compareAndSet = budget.compareAndSet.bind(budget);
    const persist = vi
      .spyOn(budget, "compareAndSet")
      .mockImplementationOnce(compareAndSet)
      .mockRejectedValueOnce(new Error("simulated loss of checkpoint"));
    await expect(reader().readFile(123)).rejects.toThrow("simulated loss of checkpoint");
    advance(60_000);
    await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
    expect(source.readFile).toHaveBeenCalledTimes(1);
    expect((await budget.load())?.state.pendingUntilMs).toBeGreaterThan(0);
    persist.mockRestore();
  });

  it("does not ask upstream when the durable read or claim fails", async () => {
    const { reader, source, budget } = setup();
    vi.spyOn(budget, "load").mockRejectedValueOnce(new Error("unavailable"));
    await expect(reader().readSequence()).rejects.toThrow("unavailable");
    vi.spyOn(budget, "compareAndSet").mockRejectedValueOnce(new Error("ambiguous write"));
    await expect(reader().readSequence()).rejects.toThrow("ambiguous write");
    expect(source.readSequence).not.toHaveBeenCalled();
  });
});

it("caps UTC-hour misses across fresh invocations and resumes only at the next hour", async () => {
  const { reader, source, advance } = setup();
  for (let i = 0; i < 49; i += 1) {
    await expect(reader().readFile(123)).resolves.toBe("missing");
    advance(60_000);
  }
  await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
  expect(source.readFile).toHaveBeenCalledTimes(49);
  advance(11 * 60_000);
  await expect(reader().readFile(123)).resolves.toBe("missing");
});

it("caps sequence requests at nine per UTC hour including fresh readers", async () => {
  const { reader, source, advance } = setup();
  for (let i = 0; i < 9; i += 1) {
    await expect(reader().readSequence()).resolves.toBe(123);
    advance(5 * 60_000);
  }
  await expect(reader().readSequence()).rejects.toHaveProperty("retryAtMs");
  expect(source.readSequence).toHaveBeenCalledTimes(9);
  advance(15 * 60_000);
  await expect(reader().readSequence()).resolves.toBe(123);
});

it("does not reset an unknown pre-upgrade hourly allowance", async () => {
  const { reader, budget, source, advance } = setup();
  await budget.compareAndSet(null, {
    revision: "old",
    state: {
      lastRequestMs: Date.parse("2026-01-01T00:00:00Z"),
      sequenceAskedMs: 0,
      missesMs: [],
      blockedUntilMs: 0,
      pendingUntilMs: 0,
    },
  });
  await expect(reader().readFile(123)).rejects.toHaveProperty("retryAtMs");
  expect(source.readFile).not.toHaveBeenCalled();
  advance(60 * 60_000);
  await expect(reader().readFile(123)).resolves.toBe("missing");
});
