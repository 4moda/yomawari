import { createToken } from "../../di/token";
import type { Killmail } from "@yomawari/shared/domain/activity/killmail.entity";

/** Reads recent killmails observed since a cutoff timestamp from an external source (zKillboard). */
export interface KillmailSource {
  /** Rejects while the source has no current data: that is not the same as no kills. */
  fetchRecentKills(since: Date): Promise<readonly Killmail[]>;
  /**
   * How far back from now the kills reach without a gap; null without data. It is later than asked
   * for while the source is still filling up, and about now while it catches up after a break.
   */
  historySince(): Date | null;
  /** While the source has been told to stay away: until when. */
  blockedUntil(): Date | null;
}

export const KILLMAIL_SOURCE_TOKEN = createToken<KillmailSource>("activity.KillmailSource");
