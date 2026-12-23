import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type GetObjectCommandOutput,
  type HeadObjectCommandOutput,
  type PutObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { UnreadableFeedGeneration } from "../../application/activity/feed-publication.port";
import { HISTORY_CACHE_SECONDS } from "../../application/activity/killmail-files.port";
import { decodeFanoutNotification, systemHistorySchema } from "./killmail-notification.client";

type Request = { abortSignal: AbortSignal };
type FeedObject = Pick<
  GetObjectCommandOutput,
  "$metadata" | "ContentLength" | "ETag" | "Metadata"
> & {
  Body?: { transformToWebStream(): ReadableStream<unknown> };
};

export interface FeedPublicationS3Client {
  send(command: GetObjectCommand, options: Request): Promise<FeedObject>;
  send(command: HeadObjectCommand, options: Request): Promise<HeadObjectCommandOutput>;
  send(command: PutObjectCommand, options: Request): Promise<PutObjectCommandOutput>;
}

type FeedAsset = { readonly kind: "checkpoint" | "latest" | "notification" };

const MAX_OBJECT_BYTES = 16 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 30_000;
const publishedCursor = z.object({ lastCursor: z.number().int().nonnegative() });
const request = () => ({ abortSignal: AbortSignal.timeout(2_000) });

function checkedLength(length: number | undefined, max = MAX_OBJECT_BYTES): number {
  if (length === undefined || !Number.isSafeInteger(length) || length <= 0 || length > max)
    throw new Error("Invalid Feed object size.");
  return length;
}

function historyName(systemId: number): string {
  if (!Number.isSafeInteger(systemId) || systemId <= 0) throw new Error("Invalid history system.");
  return `systems/${String(systemId)}/history.json`;
}

function checkEtag(etag: string | undefined): string {
  if (!etag) throw new Error("Missing Feed ETag.");
  return etag;
}

function notificationText(bytes: Uint8Array): string {
  const body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (decodeFanoutNotification(body) === null) throw new Error("Invalid Feed notification type.");
  return body;
}

function checkGzip(bytes: Uint8Array): void {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error("Feed file must be gzip-encoded.");
}

/** Null when the content of a completely received file cannot be used. */
function decodeFile<T>(bytes: Uint8Array, schema: z.ZodType<T>): T | null {
  try {
    const text = gunzipSync(bytes, { maxOutputLength: MAX_OBJECT_BYTES }).toString("utf8");
    return schema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/** S3 access is confined to the private Feed namespace, outside Web's ordinary OAC path. */
export class S3FeedPublicationRepository {
  private readonly prefix: string;
  private readonly bucket: { Bucket: string; ExpectedBucketOwner: string };

  constructor(
    phase: string,
    accountId: string,
    private readonly client: FeedPublicationS3Client,
  ) {
    if ((phase !== "dev" && phase !== "prd") || !/^[0-9]{12}$/.test(accountId))
      throw new Error("Invalid Feed storage target.");
    this.prefix = `feed/yomawari/${phase}`;
    this.bucket = { Bucket: "eve-common-web", ExpectedBucketOwner: accountId };
  }

  /** Stage already-rendered bytes. Retrying the same upload cannot replace a staged object. */
  async stage(id: string, asset: FeedAsset, bytes: Uint8Array): Promise<void> {
    checkedLength(bytes.byteLength, asset.kind === "notification" ? MAX_MESSAGE_BYTES : undefined);
    if (asset.kind === "notification") notificationText(bytes);
    if (asset.kind === "latest") checkGzip(bytes);

    const Key = this.stagedKey(id, asset.kind);
    try {
      await this.client.send(
        new PutObjectCommand({ ...this.bucket, Key, Body: bytes, IfNoneMatch: "*" }),
        request(),
      );
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "PreconditionFailed") throw error;
      const existing = await this.read(Key, bytes.byteLength);
      if (!Buffer.from(existing.bytes).equals(bytes))
        throw new Error("Cannot replace an immutable staged Feed object.", { cause: error });
    }
  }

  async verifyCheckpoint(id: string): Promise<void> {
    const { ContentLength } = await this.client.send(
      new HeadObjectCommand({ ...this.bucket, Key: this.stagedKey(id, "checkpoint") }),
      request(),
    );
    checkedLength(ContentLength);
  }

  async readCheckpoint(id: string): Promise<Uint8Array> {
    return this.readStaged(id, "checkpoint");
  }

  /** The last cursor in latest.json, or null when there is no usable file. */
  async readPublishedCursor(): Promise<number | null> {
    const object = await this.readPublished("latest.json");
    return object && (decodeFile(object.bytes, publishedCursor)?.lastCursor ?? null);
  }

  /**
   * The published history of one system, or null when S3 says it is missing or denies the read.
   * `history` is null when the file is there but its content cannot be used.
   */
  async readHistory(systemId: number) {
    const object = await this.readPublished(historyName(systemId));
    if (object === null) return null;
    const history = decodeFile(
      object.bytes,
      systemHistorySchema.refine(
        (file) =>
          file.systemId === systemId && file.killmails.every((k) => k.systemId === systemId),
        "Wrong Feed history system",
      ),
    );
    return { history, etag: object.etag, generation: object.generation };
  }

  /** `etag` is what readHistory returned, so a file changed since then is never replaced. */
  async writeHistory(
    id: string,
    systemId: number,
    bytes: Uint8Array,
    etag: string | null,
  ): Promise<void> {
    const cache = `max-age=${String(HISTORY_CACHE_SECONDS)}`;
    await this.publishFile(id, historyName(systemId), bytes, cache, etag);
  }

  async publishLatest(id: string): Promise<void> {
    const bytes = await this.readStaged(id, "latest");
    const current = await this.headPublished("latest.json");
    if (current?.Metadata?.["generation"] === id) return;
    const etag = current === null ? null : checkEtag(current.ETag);
    await this.publishFile(id, "latest.json", bytes, "no-cache, no-store", etag);
  }

  async readNotification(id: string): Promise<string> {
    const { bytes } = await this.read(this.stagedKey(id, "notification"), MAX_MESSAGE_BYTES);
    return notificationText(bytes);
  }

  private stagedKey(id: string, name: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
      throw new Error("Invalid Feed generation ID.");
    return `${this.prefix}/internal/${id}/${name}`;
  }

  private async readStaged(id: string, name: "checkpoint" | "latest"): Promise<Uint8Array> {
    try {
      return (await this.read(this.stagedKey(id, name))).bytes;
    } catch (error) {
      if (maybeMissing(error)) throw new UnreadableFeedGeneration(id, { cause: error });
      throw error;
    }
  }

  private async readPublished(name: string) {
    try {
      return await this.read(this.published(name).Key);
    } catch (error) {
      if (maybeMissing(error)) return null;
      throw error;
    }
  }

  private async read(Key: string, max?: number) {
    const options = request();
    const object = await this.client.send(new GetObjectCommand({ ...this.bucket, Key }), options);
    if (!object.Body) throw new Error("Missing staged Feed body.");
    const reader = object.Body.transformToWebStream().getReader();
    const signal = options.abortSignal;
    const cancel = () => {
      void reader.cancel().catch(() => undefined);
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      signal.throwIfAborted();
      const bytes = new Uint8Array(checkedLength(object.ContentLength, max));
      let offset = 0;
      for (;;) {
        const result = await reader.read();
        signal.throwIfAborted();
        if (result.done) break;
        const part = result.value;
        if (!(part instanceof Uint8Array) || offset + part.byteLength > bytes.byteLength)
          throw new Error("Oversize staged Feed body.");
        bytes.set(part, offset);
        offset += part.byteLength;
      }
      if (offset !== bytes.byteLength) throw new Error("Incomplete staged Feed object.");
      return {
        bytes,
        etag: checkEtag(object.ETag),
        generation: object.Metadata?.["generation"],
      };
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
      reader.releaseLock();
    }
  }

  private async publishFile(
    generation: string,
    name: string,
    bytes: Uint8Array,
    CacheControl: string,
    etag: string | null,
  ): Promise<void> {
    checkGzip(bytes);
    await this.client.send(
      new PutObjectCommand({
        ...this.published(name),
        Body: bytes,
        ContentType: "application/json",
        ContentEncoding: "gzip",
        CacheControl,
        Metadata: { generation },
        // A delayed write must not overwrite a different object observed by a later run.
        ...(etag === null ? { IfNoneMatch: "*" } : { IfMatch: etag }),
      }),
      request(),
    );
  }

  private published(name: string) {
    return { ...this.bucket, Key: `${this.prefix}/files/killmails/v1/${name}` };
  }

  private async headPublished(name: string) {
    try {
      return await this.client.send(new HeadObjectCommand(this.published(name)), request());
    } catch (error) {
      if (maybeMissing(error)) return null;
      throw error;
    }
  }
}

/**
 * With no ListBucket, a missing object is a 403. For a published file the caller may then only
 * create it (`If-None-Match: *`), so a denied read never turns into an overwrite.
 */
function maybeMissing(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  // S3 can send a bodyless HEAD error that the SDK names "Unknown".
  const metadata = "$metadata" in error ? error.$metadata : undefined;
  const status =
    metadata && typeof metadata === "object" && "httpStatusCode" in metadata
      ? metadata.httpStatusCode
      : undefined;
  return (
    status === 403 ||
    status === 404 ||
    (status === undefined &&
      ["NoSuchKey", "NotFound", "Forbidden", "AccessDenied"].includes(error.name))
  );
}
