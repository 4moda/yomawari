import { createToken } from "../../di/token";
import type { Killmail } from "../domain/killmail.entity";

/** Reads recent killmails observed since a cutoff timestamp from an external source (zKillboard). */
export interface KillmailSource {
  /** Rejects while the source has no current data: that is not the same as no kills. */
  fetchRecentKills(since: Date): Promise<readonly Killmail[]>;
  /** How far back the kills reach (the source may still be filling up); null without data. */
  historySince(): Date | null;
}

export const KILLMAIL_SOURCE_TOKEN = createToken<KillmailSource>("activity.KillmailSource");
