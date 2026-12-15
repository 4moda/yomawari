import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";

/** The intel channel names the user has set. */
export interface IntelChannelSource {
  channelsOf(characterId: CharacterId): Promise<readonly string[]>;
}

export const INTEL_CHANNEL_SOURCE_TOKEN = createToken<IntelChannelSource>(
  "ingestion.IntelChannelSource",
);
