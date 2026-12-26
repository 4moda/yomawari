import { expect, it, vi } from "vitest";
import { UnreadableFeedGeneration } from "../../application/activity/feed-publication.port";
import { CloudFeedStateRepository } from "./cloud-feed-state.repository";
import { FeedGenerationRepository, mergeHistory } from "./feed-generation.repository";
import { systemHistorySchema } from "./killmail-notification.client";
import { S3FeedPublicationRepository } from "./s3-feed-publication.repository";

it("pins the reader state at staging and restores it into an independent reader", async () => {
  const files = new S3FeedPublicationRepository("dev", "123456789012", { send: vi.fn() });
  const stage = vi.spyOn(files, "stage").mockResolvedValue();
  const generations = new FeedGenerationRepository(files);
  const state = new CloudFeedStateRepository();
  state.markSequenceAsked(12345);
  const id = await generations.stage(state, { history: [], latest: null, notifications: [] });
  state.markSequenceAsked(99999);
  const bytes = stage.mock.calls[0]?.[2];
  if (!bytes) throw new Error("Missing staged checkpoint");
  vi.spyOn(files, "readCheckpoint").mockResolvedValue(bytes);
  const restored = await generations.takeState(id);
  expect(restored.sequenceAskedMs()).toBe(12345);
  await expect(generations.publishHistory(id, 0)).rejects.toThrow(UnreadableFeedGeneration);
});

it("merges by publication time, caps by occurrence and drops unused names", () => {
  const at = "2026-01-01T00:00:00.000Z";
  const victim = {
    characterId: 1,
    corporationId: null,
    allianceId: null,
    shipTypeId: null,
    shipGroupId: null,
  };
  const kill = {
    systemId: 42,
    sequence: 1,
    publishedAt: at,
    occurredAt: at,
    victim,
    attackers: [],
    totalValue: 0,
  };
  const previous = systemHistorySchema.parse({
    v: 1,
    systemId: 42,
    updatedAt: at,
    names: { 1: "old", 2: "unused" },
    tickers: {},
    killmails: Array.from({ length: 100 }, (_, i) => ({ ...kill, id: i + 1 })),
  });
  const changes = systemHistorySchema.parse({
    ...previous,
    names: { 1: "new" },
    killmails: [
      { ...kill, id: 101 },
      { ...kill, id: 100, sequence: 2 },
      { ...kill, id: 99, sequence: 10, publishedAt: "2025-12-31T00:00:00.000Z" },
    ],
  });
  const merged = mergeHistory(previous, changes);
  expect(merged.killmails).toHaveLength(100);
  expect(merged.killmails.slice(0, 3).map((k) => [k.id, k.sequence])).toEqual([
    [101, 1],
    [100, 2],
    [99, 1],
  ]);
  expect(merged.names).toEqual({ 1: "new" });
  expect(mergeHistory(merged, changes)).toEqual(merged);
});
