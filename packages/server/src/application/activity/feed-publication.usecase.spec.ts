import { describe, expect, it, vi } from "vitest";
import type { FeedCheckpoint, FeedCheckpointStore } from "./feed-publication.port";
import { FeedPublication } from "./feed-publication.usecase";

const candidate = { id: "next", historyFiles: 2, latest: true, notification: true };
const ready = () => true;
const raw = '{"v":1,"id":"fixed-observation","killmails":[{"cursor":5}]}';

function createScenario() {
  let saved: FeedCheckpoint = { revision: 1, generation: "old", pending: null };
  const compareAndSet = vi.fn<FeedCheckpointStore["compareAndSet"]>((expected, replacement) => {
    if (expected !== saved.revision) return Promise.resolve(false);
    saved = replacement;
    return Promise.resolve(true);
  });
  const checkpoints = { load: () => Promise.resolve(saved), compareAndSet };
  const writes: string[] = [];
  const files = {
    verifyCheckpoint: vi.fn().mockResolvedValue(undefined),
    publishHistory: vi.fn((_id: string, index: number) => {
      writes.push(`history ${String(index)}`);
      return Promise.resolve();
    }),
    publishLatest: vi.fn(() => {
      writes.push("latest");
      return Promise.resolve();
    }),
    readNotification: vi.fn().mockResolvedValue(raw),
  };
  const notifications = {
    publish: vi.fn((message: string) => {
      writes.push(message);
      return Promise.resolve();
    }),
  };
  return {
    worker: () => new FeedPublication(checkpoints, files, notifications),
    files,
    writes,
    notifications,
    checkpoints,
  };
}

describe("staged Feed publication", () => {
  it("does not trim latest, publish, or expose the next checkpoint before all history is copied", async () => {
    const { worker, writes, files, checkpoints } = createScenario();
    const history = files.publishHistory.getMockImplementation();
    if (!history) throw new Error("Missing history fake");
    files.publishHistory
      .mockImplementationOnce(history)
      .mockRejectedValueOnce(new Error("history unavailable"));
    await expect(worker().begin("old", candidate)).resolves.toBe(true);
    await expect(worker().resume(ready)).rejects.toThrow("history unavailable");
    expect(await checkpoints.load()).toMatchObject({
      generation: "old",
      pending: { id: "next", historyWritten: 1, latestWritten: false },
    });
    expect(writes).toEqual(["history 0"]);
    await expect(worker().begin("old", { ...candidate, id: "another" })).resolves.toBe(false);
    await expect(worker().resume(ready)).resolves.toEqual({ ready: true, generation: "next" });
    expect(writes).toEqual(["history 0", "history 1", "latest", raw]);
  });

  it("leaves notifications and the checkpoint untouched when the latest write fails", async () => {
    const { worker, files, writes, checkpoints } = createScenario();
    await worker().begin("old", { ...candidate, historyFiles: 0 });
    files.publishLatest.mockRejectedValueOnce(new Error("latest unavailable"));
    await expect(worker().resume(ready)).rejects.toThrow("latest unavailable");
    expect(await checkpoints.load()).toMatchObject({
      generation: "old",
      pending: { id: "next", latestWritten: false },
    });
    expect(writes).toEqual([]);
    await expect(worker().resume(ready)).resolves.toEqual({ ready: true, generation: "next" });
    expect(writes).toEqual(["latest", raw]);
  });

  it.each(["ack", "checkpoint"])("reuses the same notification after a lost %s", async (fail) => {
    const { worker, writes, notifications, checkpoints } = createScenario();
    if (fail === "ack")
      notifications.publish.mockImplementationOnce((body) => {
        writes.push(body);
        return Promise.reject(new Error("SNS ack lost"));
      });
    await worker().begin("old", { ...candidate, historyFiles: 0 });
    if (fail === "checkpoint") {
      const save = checkpoints.compareAndSet.getMockImplementation();
      if (!save) throw new Error("Missing checkpoint fake");
      checkpoints.compareAndSet
        .mockImplementationOnce(save)
        .mockRejectedValueOnce(new Error("lost commit"));
    }

    await expect(worker().resume(ready)).rejects.toThrow();
    expect(await checkpoints.load()).toMatchObject({
      generation: "old",
      pending: { id: "next", latestWritten: true },
    });
    expect(writes).toEqual(["latest", raw]);
    await expect(worker().resume(ready)).resolves.toEqual({ ready: true, generation: "next" });
    expect(writes).toEqual(["latest", raw, raw]);
    expect(notifications.publish.mock.calls).toEqual([[raw], [raw]]);
  });

  it("returns not-ready at the caller's deadline and does not expose the old cursor for a new read", async () => {
    const { worker, writes, checkpoints } = createScenario();
    await worker().begin("old", candidate);
    await expect(worker().resume(() => writes.length === 0)).resolves.toEqual({ ready: false });
    expect(writes).toEqual(["history 0"]);
    expect((await checkpoints.load()).generation).toBe("old");
    await expect(worker().resume(() => false)).resolves.toEqual({ ready: false });
    expect(writes).toEqual(["history 0"]);
  });

  it("discards only the generation that was unreadable, and writes nothing after a race", async () => {
    const { worker, checkpoints } = createScenario();
    await expect(worker().discard("another")).resolves.toBe(false);
    expect(checkpoints.compareAndSet).not.toHaveBeenCalled();
    await worker().begin("old", candidate);
    // The generation being published is the one resume reads, not the last complete one.
    await expect(worker().discard("old")).resolves.toBe(false);

    checkpoints.compareAndSet.mockResolvedValueOnce(false);
    await expect(worker().discard("next")).resolves.toBe(false);
    expect(await checkpoints.load()).toMatchObject({ revision: 2, pending: { id: "next" } });

    await expect(worker().discard("next")).resolves.toBe(true);
    expect(await checkpoints.load()).toEqual({ revision: 3, generation: null, pending: null });
  });

  it("can publish a fresh latest for an empty minute without any notification", async () => {
    const { worker, writes, files, checkpoints } = createScenario();
    await expect(worker().begin("stale", candidate)).resolves.toBe(false);
    files.verifyCheckpoint.mockRejectedValueOnce(new Error("checkpoint missing"));
    await expect(worker().begin("old", candidate)).rejects.toThrow("checkpoint missing");
    expect((await checkpoints.load()).pending).toBeNull();
    await worker().begin("old", { ...candidate, historyFiles: 0, notification: false });
    await expect(worker().resume(ready)).resolves.toEqual({ ready: true, generation: "next" });
    expect(writes).toEqual(["latest"]);
  });
});
