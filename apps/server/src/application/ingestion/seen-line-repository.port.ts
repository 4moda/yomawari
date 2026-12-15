import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import type { LogLine } from "@yomawari/domain/ingestion/log-line.value";

/**
 * Remembers which lines an owner has sent, without keeping their text. Lines are the same when
 * their kind, channel (without case), time, speaker and text are.
 */
export interface SeenLineRepository {
  /** True when the line is new, and remembers it, in one step. */
  addIfNew(ownerId: OwnerId, line: LogLine): Promise<boolean>;
}

export const SEEN_LINE_REPOSITORY_TOKEN = createToken<SeenLineRepository>(
  "ingestion.SeenLineRepository",
);
