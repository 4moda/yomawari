import { expect, it, vi } from "vitest";
import { R2z2StateRepository } from "./r2z2-state.repository";
import { FeedGenerationRepository } from "./feed-generation.repository";
import { S3FeedPublicationRepository } from "./s3-feed-publication.repository";

it("pins the reader state at staging and restores it into an independent reader", async () => {
  const files = new S3FeedPublicationRepository("dev", "123456789012", { send: vi.fn() });
  const stage = vi.spyOn(files, "stage").mockResolvedValue();
  const generations = new FeedGenerationRepository(files);
  const state = new R2z2StateRepository(":memory:");
  try {
    state.markSequenceAsked(12345);
    await generations.stage("one", state, [], []);
    state.markSequenceAsked(99999);
    const bytes = stage.mock.calls[0]?.[2];
    if (!bytes) throw new Error("Missing staged checkpoint");
    vi.spyOn(files, "readCheckpoint").mockResolvedValue(bytes);
    const restored = await generations.takeState("one");
    try {
      expect(restored.sequenceAskedMs()).toBe(12345);
    } finally {
      restored.close();
    }
    await expect(generations.publishHistory("one", 0)).rejects.toThrow("Missing pinned");
  } finally {
    state.close();
    generations.close();
  }
});
