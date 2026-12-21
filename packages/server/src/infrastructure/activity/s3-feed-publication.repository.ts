import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type GetObjectCommandOutput,
  type HeadObjectCommandOutput,
  type PutObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { gunzipSync } from "node:zlib";
import {
  MAX_FEED_HISTORY_FILES,
  type StagedFeedFiles,
} from "../../application/activity/feed-publication.port";
import { HISTORY_CACHE_SECONDS } from "../../application/activity/killmail-files.port";
import { decodeFanoutNotification, systemHistorySchema } from "./killmail-notification.client";

type Request = { abortSignal: AbortSignal };
type FeedObject = Pick<GetObjectCommandOutput, "$metadata" | "ContentLength" | "Metadata"> & {
  Body?: { transformToWebStream(): ReadableStream<unknown> };
};

export interface FeedPublicationS3Client {
  send(command: GetObjectCommand, options: Request): Promise<FeedObject>;
  send(command: HeadObjectCommand, options: Request): Promise<HeadObjectCommandOutput>;
  send(command: PutObjectCommand, options: Request): Promise<PutObjectCommandOutput>;
}

type FeedAsset =
  | { readonly kind: "checkpoint" | "latest" | "notification" }
  | { readonly kind: "history"; readonly index: number; readonly systemId: number };

const MAX_OBJECT_BYTES = 16 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 30_000;
const request = () => ({ abortSignal: AbortSignal.timeout(2_000) });

function checkedLength(length: number | undefined, max = MAX_OBJECT_BYTES): number {
  if (length === undefined || !Number.isSafeInteger(length) || length <= 0 || length > max)
    throw new Error("Invalid Feed object size.");
  return length;
}

function historyName(index: number): string {
  if (!Number.isSafeInteger(index) || index < 0 || index >= MAX_FEED_HISTORY_FILES)
    throw new Error("Invalid staged history index.");
  return `history/${String(index)}`;
}

function checkSystemId(systemId: number): string {
  if (!Number.isSafeInteger(systemId) || systemId <= 0) throw new Error("Invalid history system.");
  return String(systemId);
}

function notificationText(bytes: Uint8Array): string {
  const body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (decodeFanoutNotification(body) === null) throw new Error("Invalid Feed notification type.");
  return body;
}

function checkGzip(bytes: Uint8Array): void {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error("Feed file must be gzip-encoded.");
}

/** S3 access is confined to the private Feed namespace, outside Web's ordinary OAC path. */
export class S3FeedPublicationRepository implements StagedFeedFiles {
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
    let name: string = asset.kind;
    let system: string | undefined;
    checkedLength(bytes.byteLength, asset.kind === "notification" ? MAX_MESSAGE_BYTES : undefined);
    if (asset.kind === "history") {
      name = historyName(asset.index);
      system = checkSystemId(asset.systemId);
    }
    if (asset.kind === "notification") notificationText(bytes);
    if (asset.kind === "history" || asset.kind === "latest") checkGzip(bytes);

    const Key = this.stagedKey(id, name);
    try {
      await this.client.send(
        new PutObjectCommand({
          ...this.bucket,
          Key,
          Body: bytes,
          IfNoneMatch: "*",
          ...(system === undefined ? {} : { Metadata: { system } }),
        }),
        request(),
      );
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "PreconditionFailed") throw error;
      const existing = await this.read(Key, bytes.byteLength);
      if (existing.system !== system || !Buffer.from(existing.bytes).equals(bytes))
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
    return (await this.read(this.stagedKey(id, "checkpoint"))).bytes;
  }

  async readHistory(systemId: number) {
    const key = `${this.prefix}/files/killmails/v1/systems/${checkSystemId(systemId)}/history.json`;
    let bytes: Uint8Array;
    try {
      bytes = (await this.read(key)).bytes;
    } catch (error) {
      // A permission error must never cause an existing history to be replaced.
      if (error instanceof Error && (error.name === "NoSuchKey" || error.name === "NotFound"))
        return null;
      throw error;
    }
    const history = systemHistorySchema.parse(
      JSON.parse(gunzipSync(bytes, { maxOutputLength: MAX_OBJECT_BYTES }).toString("utf8")),
    );
    if (history.systemId !== systemId || history.killmails.some((k) => k.systemId !== systemId))
      throw new Error("Wrong Feed history system.");
    return history;
  }

  async publishHistory(id: string, index: number): Promise<void> {
    const { bytes, system } = await this.read(this.stagedKey(id, historyName(index)));
    const systemId = checkSystemId(Number(system));
    if (systemId !== system) throw new Error("Invalid staged history metadata.");
    await this.publishFile(
      id,
      `systems/${systemId}/history.json`,
      bytes,
      `max-age=${String(HISTORY_CACHE_SECONDS)}`,
    );
  }

  async publishLatest(id: string): Promise<void> {
    const { bytes } = await this.read(this.stagedKey(id, "latest"));
    await this.publishFile(id, "latest.json", bytes, "no-cache, no-store");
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
      return { bytes, system: object.Metadata?.["system"] };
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
  ): Promise<void> {
    checkGzip(bytes);
    const object = { ...this.bucket, Key: `${this.prefix}/files/killmails/v1/${name}` };
    const current = await this.headPublished(object);
    if (current?.Metadata?.["generation"] === generation) return;
    if (current !== null && !current.ETag) throw new Error("Missing published Feed ETag.");
    await this.client.send(
      new PutObjectCommand({
        ...object,
        Body: bytes,
        ContentType: "application/json",
        ContentEncoding: "gzip",
        CacheControl,
        Metadata: { generation },
        // A delayed write must not overwrite a different object observed by a later run.
        ...(current?.ETag === undefined ? { IfNoneMatch: "*" } : { IfMatch: current.ETag }),
      }),
      request(),
    );
  }

  private async headPublished(object: {
    Bucket: string;
    Key: string;
    ExpectedBucketOwner: string;
  }) {
    try {
      return await this.client.send(new HeadObjectCommand(object), request());
    } catch (error) {
      // With no ListBucket, a missing object can be 403. Only try a create-only
      // write in either case; never translate a denied HEAD into an overwrite.
      if (!(error instanceof Error)) throw error;
      // S3 can send a bodyless HEAD error that the SDK names "Unknown".
      const metadata = "$metadata" in error ? error.$metadata : undefined;
      const status =
        metadata && typeof metadata === "object" && "httpStatusCode" in metadata
          ? metadata.httpStatusCode
          : undefined;
      if (
        status === 403 ||
        status === 404 ||
        (status === undefined &&
          (error.name === "NotFound" ||
            error.name === "Forbidden" ||
            error.name === "AccessDenied"))
      )
        return null;
      throw error;
    }
  }
}
