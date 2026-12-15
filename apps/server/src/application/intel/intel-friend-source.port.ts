import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";

/** The logged-in viewer, to read their contacts with. */
export interface IntelViewer {
  readonly characterId: CharacterId;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

export interface IntelFriendCheck {
  /** Only a `friendly` player counts as a friend. */
  relationOf(player: {
    readonly characterId: number;
    readonly corporationId: number | null;
    readonly allianceId: number | null;
  }): "friendly" | "neutral" | "hostile";
  /** False when the viewer's contacts could not be read. */
  readonly personalized: boolean;
}

/** Who the viewer counts as friendly (Diplomacy, bridged in composition). Never rejects. */
export interface IntelFriendSource {
  friendsOf(viewer: IntelViewer | null): Promise<IntelFriendCheck>;
}

export const INTEL_FRIEND_SOURCE_TOKEN = createToken<IntelFriendSource>("intel.IntelFriendSource");
