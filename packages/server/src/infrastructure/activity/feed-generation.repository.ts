import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import {
  MAX_FEED_HISTORY_FILES,
  type StagedFeedFiles,
} from "../../application/activity/feed-publication.port";
import { R2z2StateRepository } from "./r2z2-state.repository";
import type { S3FeedPublicationRepository } from "./s3-feed-publication.repository";
import { decodeFanoutNotification } from "./killmail-notification.client";

const manifest = z.strictObject({
  v: z.literal(1),
  state: z.string(),
  history: z.array(z.number().int().positive()).max(MAX_FEED_HISTORY_FILES),
  notifications: z.array(z.string().max(30_000)).max(2),
});

/** An immutable snapshot pins every history body, including across partial hourly publication. */
export class FeedGenerationRepository implements StagedFeedFiles {
  private loaded:
    | { id: string; state: R2z2StateRepository; history: number[]; notifications: string[] }
    | undefined;

  constructor(private readonly objects: S3FeedPublicationRepository) {}

  async stage(
    id: string,
    state: R2z2StateRepository,
    history: number[],
    notifications: string[],
  ): Promise<void> {
    const body = manifest.parse({
      v: 1,
      state: Buffer.from(state.snapshot()).toString("base64"),
      history,
      notifications,
    });
    for (const text of notifications)
      if (decodeFanoutNotification(text) === null)
        throw new Error("Invalid Feed batch notification.");
    const bytes = Buffer.from(JSON.stringify(body));
    if (bytes.byteLength > 24 * 1024 * 1024)
      throw new Error("Feed generation exceeds its bounded size.");
    await this.objects.stage(id, { kind: "checkpoint" }, gzipSync(bytes));
  }

  async restore(id: string): Promise<R2z2StateRepository> {
    if (this.loaded?.id === id) return this.loaded.state;
    this.close();
    const bytes = await this.objects.readCheckpoint(id);
    const body = manifest.parse(
      JSON.parse(gunzipSync(bytes, { maxOutputLength: 24 * 1024 * 1024 }).toString("utf8")),
    );
    const state = new R2z2StateRepository(":memory:");
    try {
      state.restoreSnapshot(Buffer.from(body.state, "base64"));
      this.loaded = { id, state, history: body.history, notifications: body.notifications };
      return state;
    } catch (error) {
      state.close();
      throw error;
    }
  }

  /** Transfer the committed reader state without serializing/parsing another full copy. */
  async takeState(id: string): Promise<R2z2StateRepository> {
    const state = await this.restore(id);
    this.loaded = undefined;
    return state;
  }

  verifyCheckpoint(id: string) {
    return this.objects.verifyCheckpoint(id);
  }
  publishLatest(id: string) {
    return this.objects.publishLatest(id);
  }
  async readNotification(id: string): Promise<string> {
    await this.restore(id);
    return JSON.stringify(this.loaded?.notifications);
  }

  async publishHistory(id: string, index: number): Promise<void> {
    const state = await this.restore(id);
    const systemId = this.loaded?.history[index];
    if (systemId === undefined) throw new Error("Missing pinned Feed history.");
    const history = state.systemKillmails(systemId);
    if (history === null) throw new Error("Missing pinned Feed history body.");
    await this.objects.stage(
      id,
      { kind: "history", index, systemId },
      gzipSync(JSON.stringify(history)),
    );
    await this.objects.publishHistory(id, index);
  }

  close(): void {
    this.loaded?.state.close();
    this.loaded = undefined;
  }
}
