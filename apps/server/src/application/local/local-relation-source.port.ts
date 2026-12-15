import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { LocalRelation } from "@yomawari/domain/local/local-assessment.value";
import type { LocalViewerAuth } from "./local-pilot-lookup.port";

export interface LocalViewerRelations {
  relationOf(pilot: {
    readonly characterId: CharacterId;
    readonly corporationId: number | null;
    readonly allianceId: number | null;
  }): LocalRelation;
  /** False when logged out or the contacts could not be read. */
  readonly personalized: boolean;
}

/** The viewer's relations, without coupling `local/` to `diplomacy/`. Never rejects. */
export interface LocalRelationSource {
  relationsOf(viewer: LocalViewerAuth | null): Promise<LocalViewerRelations>;
}

export const LOCAL_RELATION_SOURCE_TOKEN = createToken<LocalRelationSource>(
  "local.LocalRelationSource",
);
