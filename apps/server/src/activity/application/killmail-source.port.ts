import { createToken } from "../../di/token";
import type { Killmail } from "../domain/killmail.entity";

/** Reads recent killmails observed since a cutoff timestamp from an external source (zKillboard). */
export interface KillmailSource {
  fetchRecentKills(since: Date): Promise<readonly Killmail[]>;
}

export const KILLMAIL_SOURCE_TOKEN = createToken<KillmailSource>("activity.KillmailSource");
