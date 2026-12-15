import { createToken } from "../../di/token";
import type { LocalViewerAuth } from "./local-pilot-lookup.port";
import type { LocalActiveGang } from "@yomawari/domain/local/gang-matcher.service";

/** The active gangs, without coupling `local/` to `threat/`. */
export interface LocalGangSource {
  /** The gangs as the viewer may see them. Rejects while there is no data. */
  fetchActiveGangs(viewer: LocalViewerAuth | null): Promise<readonly LocalActiveGang[]>;
}

export const LOCAL_GANG_SOURCE_TOKEN = createToken<LocalGangSource>("local.LocalGangSource");
