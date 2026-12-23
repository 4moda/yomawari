import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import {
  MAX_FEED_HISTORY_FILES,
  type StagedFeedFiles,
} from "../../application/activity/feed-publication.port";
import { CloudFeedStateRepository } from "./cloud-feed-state.repository";
import { HISTORY_KILLS } from "../../application/activity/killmail-files.port";
import type { S3FeedPublicationRepository } from "./s3-feed-publication.repository";
import { decodeFanoutNotification, systemHistorySchema } from "./killmail-notification.client";

const manifest = z.strictObject({
  v: z.literal(1),
  state: z.string(),
  history: z.array(z.number().int().positive()).max(MAX_FEED_HISTORY_FILES),
  notifications: z.array(z.string().max(30_000)).max(2),
});

/** Pins only this generation's changes. Older history is read from S3 one system at a time. */
export class FeedGenerationRepository implements StagedFeedFiles {
  private loaded:
    | { id: string; state: CloudFeedStateRepository; history: number[]; notifications: string[] }
    | undefined;

  constructor(private readonly objects: S3FeedPublicationRepository) {}

  async stage(
    id: string,
    state: CloudFeedStateRepository,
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

  async restore(id: string): Promise<CloudFeedStateRepository> {
    if (this.loaded?.id === id) return this.loaded.state;
    this.close();
    const bytes = await this.objects.readCheckpoint(id);
    const body = manifest.parse(
      JSON.parse(gunzipSync(bytes, { maxOutputLength: 24 * 1024 * 1024 }).toString("utf8")),
    );
    const state = new CloudFeedStateRepository();
    state.restoreSnapshot(Buffer.from(body.state, "base64"));
    this.loaded = { id, state, history: body.history, notifications: body.notifications };
    return state;
  }

  /** Transfer the committed reader state without serializing/parsing another full copy. */
  async takeState(id: string): Promise<CloudFeedStateRepository> {
    const state = await this.restore(id);
    this.loaded = undefined;
    state.clearHistory();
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
    // Merging the same changes again changes nothing, so a run that stopped here just repeats.
    const current = await this.objects.readHistory(systemId);
    if (current?.generation === id) return;
    const merged = mergeHistory(current?.history ?? null, systemHistorySchema.parse(history));
    await this.objects.writeHistory(
      id,
      systemId,
      gzipSync(JSON.stringify(merged)),
      current?.etag ?? null,
    );
  }

  close(): void {
    this.loaded = undefined;
  }
}

type HistoryFile = z.output<typeof systemHistorySchema>;

export function mergeHistory(previous: HistoryFile | null, changes: HistoryFile): HistoryFile {
  const rows = new Map(previous?.killmails.map((k) => [k.id, k]));
  for (const kill of changes.killmails) {
    const old = rows.get(kill.id);
    if (
      !old ||
      kill.publishedAt > old.publishedAt ||
      (kill.publishedAt === old.publishedAt && kill.sequence > old.sequence)
    )
      rows.set(kill.id, kill);
  }
  const killmails = [...rows.values()]
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || b.id - a.id)
    .slice(0, HISTORY_KILLS);
  const used = new Set<string>();
  for (const kill of killmails)
    for (const p of [kill.victim, ...kill.attackers]) {
      for (const id of [p.characterId, p.corporationId, p.allianceId, p.shipTypeId])
        if (id !== null) used.add(String(id));
    }
  const catalog = (key: "names" | "tickers") =>
    Object.fromEntries(
      Object.entries({ ...previous?.[key], ...changes[key] }).filter(([id]) => used.has(id)),
    );
  return {
    v: 1,
    systemId: changes.systemId,
    updatedAt: changes.updatedAt,
    killmails,
    names: catalog("names"),
    tickers: catalog("tickers"),
  };
}
