import { z } from "zod";
import {
  FeedSourceError,
  type FeedBlockReason,
  type FeedFile,
  type FeedSource,
} from "../../application/activity/killmail-feed.port";
import { toKillmail, ZKILLBOARD_USER_AGENT, zkbKillEntrySchema } from "./zkillboard.client";

export const R2Z2_URL = "https://r2z2.zkillboard.com/ephemeral/";
const TIMEOUT_MS = 10_000;
const BLOCK_DIAGNOSTIC_MAX_BYTES = 4_096;
const BLOCK_DIAGNOSTIC_TIMEOUT_MS = 1_000;

const sequenceSchema = z.object({ sequence: z.number().int().positive() });

const fileSchema = z.object({
  killmail_id: z.number().int().positive(),
  /** The killmail as ESI gives it. */
  esi: z.record(z.string(), z.unknown()),
  zkb: z.unknown(),
  /** Unix seconds: when zKillboard published the file (`killmail_time` can be much older). */
  uploaded_at: z.number().int().positive(),
});

export class ZkillboardFeedClient implements FeedSource {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async readSequence(): Promise<number> {
    const body = await this.get("sequence.json");
    if (body === null) throw new FeedSourceError("zKillboard has no sequence.json", "missing");
    return sequenceSchema.parse(JSON.parse(body)).sequence;
  }

  async readFile(sequence: number): Promise<FeedFile> {
    const text = await this.get(String(sequence) + ".json");
    if (text === null) return "missing";
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return "unreadable";
    }
    const file = fileSchema.safeParse(body);
    if (!file.success) return "unreadable";
    const entry = zkbKillEntrySchema.safeParse({
      ...file.data.esi,
      killmail_id: file.data.killmail_id,
      zkb: file.data.zkb,
    });
    if (!entry.success) return "unreadable";
    const { solar_system_id: systemId, killmail_time: time } = entry.data;
    if (systemId === undefined || time === undefined) return "unreadable";
    return {
      kill: toKillmail(entry.data, systemId, new Date(time), sequence),
      publishedMs: file.data.uploaded_at * 1000,
      sequence,
    };
  }

  private async get(name: string): Promise<string | null> {
    const response = await this.fetchFn(R2Z2_URL + name, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": ZKILLBOARD_USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(connectionFailed);
    if (response.status === 404) return null;
    if (!response.ok) {
      if (response.status === 403 || response.status === 429) {
        throw new FeedSourceError(
          "zKillboard blocked the live feed",
          "rateLimited",
          parseRetryAfterMs(response.headers.get("retry-after")),
          false,
          response.status,
          await blockReason(response).catch(() => undefined),
        );
      }
      throw new FeedSourceError(
        "zKillboard could not serve the live feed",
        "failed",
        0,
        response.status >= 500,
      );
    }
    return response.text().catch(connectionFailed);
  }
}

const blockedResponseSchema = z.object({
  error: z.literal("temporarily_blocked"),
  message: z.string().optional(),
});

/** Classify only documented diagnostics. Bound the diagnostic and never retain the upstream message. */
async function blockReason(response: Response): Promise<FeedBlockReason | undefined> {
  if (
    response.status !== 429 ||
    !response.headers.get("content-type")?.startsWith("application/json")
  )
    return undefined;
  const reader = response.body?.getReader();
  if (reader === undefined) return undefined;
  const signal = AbortSignal.timeout(BLOCK_DIAGNOSTIC_TIMEOUT_MS);
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const bytes = new Uint8Array(BLOCK_DIAGNOSTIC_MAX_BYTES);
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (signal.aborted) return undefined;
      if (chunk.done) break;
      const part: unknown = chunk.value;
      if (!(part instanceof Uint8Array) || size + part.byteLength > bytes.byteLength)
        return undefined;
      bytes.set(part, size);
      size += part.byteLength;
    }
    const result = blockedResponseSchema.safeParse(
      JSON.parse(new TextDecoder().decode(bytes.subarray(0, size))),
    );
    if (!result.success) return undefined;
    const message = result.data.message ?? "";
    const reasons: FeedBlockReason[] = [];
    if (/\b404s?\b/i.test(message)) reasons.push("excessive_404s");
    if (/\bsequence\.json\b/i.test(message)) reasons.push("sequence_polling");
    if (/\brequests?\s*(?:per second|\/s)\b/i.test(message)) reasons.push("request_rate");
    return reasons.length === 1 ? reasons[0] : "temporarily_blocked";
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

/** Not `retryable`: that counts towards skipping the file, and an outage must not skip killmails. */
function connectionFailed(cause: unknown): never {
  const reason = cause instanceof Error ? cause.message : String(cause);
  throw new FeedSourceError(`zKillboard did not answer the live feed: ${reason}`, "failed");
}

function parseRetryAfterMs(header: string | null): number {
  if (header === null) return 0;
  const ms = /^\d+$/.test(header)
    ? Number(header) * 1000
    : header.endsWith(" GMT")
      ? Date.parse(header) - Date.now()
      : 0;
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}
