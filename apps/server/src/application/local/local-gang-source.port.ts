import { createToken } from "../../di/token";
import type { LocalActiveGang } from "../../domain/local/gang-matcher.service";

/** The active gangs, without coupling `local/` to `threat/`. */
export interface LocalGangSource {
  /** Rejects while there is no data. */
  fetchActiveGangs(): Promise<readonly LocalActiveGang[]>;
}

export const LOCAL_GANG_SOURCE_TOKEN = createToken<LocalGangSource>("local.LocalGangSource");
