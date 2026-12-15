import { createHash } from "node:crypto";
import { injectable } from "../../di/injectable";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { SeenLineRepository } from "../../application/ingestion/seen-line-repository.port";
import { LOG_LINE_MAX_AGE_MS, type LogLine } from "@yomawari/domain/ingestion/log-line.value";

/** The most lines remembered for one owner; the oldest go first. */
export const SEEN_LINES_PER_OWNER_MAX = 10_000;

/**
 * The lines seen, in memory, as hashes only (the text is not kept). Lines too old to be taken
 * again are dropped when the same owner adds the next one.
 */
@injectable()
export class MemorySeenLineRepository implements SeenLineRepository {
  private readonly owners = new Map<OwnerId, Map<string, number>>();

  constructor(private readonly now: () => number = Date.now) {}

  addIfNew(ownerId: OwnerId, line: LogLine): Promise<boolean> {
    const { kind, channel, time, speaker, text } = line;
    const hash = createHash("sha256")
      .update(JSON.stringify([kind, channel.toLowerCase(), time.getTime(), speaker, text]))
      .digest("base64");
    let lines = this.owners.get(ownerId);
    if (lines === undefined) this.owners.set(ownerId, (lines = new Map<string, number>()));
    if (lines.has(hash)) return Promise.resolve(false);
    lines.set(hash, time.getTime());
    // In the order they came, which is near enough the order of their times.
    for (const [oldest, at] of lines) {
      const expired = this.now() - at > LOG_LINE_MAX_AGE_MS;
      if (!expired && lines.size <= SEEN_LINES_PER_OWNER_MAX) break;
      lines.delete(oldest);
    }
    return Promise.resolve(true);
  }
}
