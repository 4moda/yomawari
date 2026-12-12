import { createToken } from "../../di/token";
import type { CharacterId } from "../../shared-kernel/character-id.value";

/** The logged-in viewer, to read their contacts with. */
export interface ViewerAuth {
  readonly characterId: CharacterId;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

export interface FriendCheck {
  isFriend(player: {
    readonly characterId: number;
    readonly corporationId: number | null;
    readonly allianceId: number | null;
  }): boolean;
  /** False when logged out or the contacts could not be read: then nobody is a friend. */
  readonly personalized: boolean;
}

/** Who the viewer counts as friendly (Diplomacy, bridged in composition). Never rejects. */
export interface FriendSource {
  friendsOf(viewer: ViewerAuth | null): Promise<FriendCheck>;
}

export const FRIEND_SOURCE_TOKEN = createToken<FriendSource>("activity.FriendSource");
