import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type {
  LocalGangMatch,
  LocalPilotAssessment,
} from "@yomawari/domain/local/local-assessment.value";

/** Credentials passed in from an authenticated viewer for standing resolution. */
export interface LocalViewerAuth {
  readonly characterId: CharacterId;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

/** Result of looking up and assessing all pilots (and any matched active gangs) in a Local snapshot. */
export interface LocalPilotLookupResult {
  readonly pilots: readonly LocalPilotAssessment[];
  readonly gangs?: readonly LocalGangMatch[];
  readonly personalized: boolean;
}

/**
 * Port used by Local to look up pilot profiles, combat records, and diplomacy standings without
 * coupling `local/` to the internals of `pilot/` or `diplomacy/`.
 */
export interface LocalPilotLookup {
  lookupPilots(
    names: readonly string[],
    auth: LocalViewerAuth | null,
    now: Date,
  ): Promise<LocalPilotLookupResult>;
}

export const LOCAL_PILOT_LOOKUP_TOKEN = createToken<LocalPilotLookup>("local.LocalPilotLookup");
