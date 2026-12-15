import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { GangPlayer } from "@yomawari/domain/threat/kill-observation.service";

/** The logged-in viewer, to read their contacts and intel with. */
export interface GangViewer {
  readonly characterId: CharacterId;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

export interface GangFriendCheck {
  /** Only a `friendly` player counts as a friend. */
  relationOf(player: GangPlayer): "friendly" | "neutral" | "hostile";
  /** False when the viewer's contacts could not be read (also without a login). */
  readonly personalized: boolean;
}

/** Who the viewer counts as friendly (Diplomacy, bridged in composition). Never rejects. */
export interface GangFriendSource {
  friendsOf(viewer: GangViewer | null): Promise<GangFriendCheck>;
}

export const GANG_FRIEND_SOURCE_TOKEN = createToken<GangFriendSource>("threat.GangFriendSource");
