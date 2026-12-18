import { createToken } from "../../di/token";
import type { Sovereignty } from "@yomawari/shared/domain/diplomacy/sovereignty.entity";

/** Reads the current sovereignty map from an external source (ESI). Implemented in infrastructure. */
export interface SovereigntySource {
  fetchSovereigntyMap(): Promise<readonly Sovereignty[]>;
}

export const SOVEREIGNTY_SOURCE_TOKEN = createToken<SovereigntySource>(
  "diplomacy.SovereigntySource",
);
