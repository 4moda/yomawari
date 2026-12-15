import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";

/** The logged-in viewer, to read their contacts with. */
export interface ViewerAuth {
  readonly characterId: CharacterId;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

/** The viewer's standing towards a victim; "friendly" also for the viewer themselves. */
export type VictimStanding = "friendly" | "neutral" | "bad" | "terrible";

export interface FriendCheck {
  /** Only a `friendly` player counts as a friend. */
  relationOf(player: {
    readonly characterId: number | null;
    readonly corporationId: number | null;
    readonly allianceId: number | null;
  }): "friendly" | "neutral" | "hostile";
  /** The same, with the two hostile standings apart: "terrible" is below -5, "bad" the rest. */
  bandOf(player: {
    readonly characterId: number | null;
    readonly corporationId: number | null;
    readonly allianceId: number | null;
  }): VictimStanding;
  /**
   * False when logged out (nobody is a friend then) or the contacts could not be read (then only
   * the own corporation and alliance are, if those are known).
   */
  readonly personalized: boolean;
}

/** Who the viewer counts as friendly (Diplomacy, bridged in composition). Never rejects. */
export interface FriendSource {
  friendsOf(viewer: ViewerAuth | null): Promise<FriendCheck>;
}

export const FRIEND_SOURCE_TOKEN = createToken<FriendSource>("activity.FriendSource");
