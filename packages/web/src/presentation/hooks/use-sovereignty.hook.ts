import type { DiplomacyRelation } from "@yomawari/shared/diplomacy";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useDiplomacyApi } from "../providers/diplomacy-api.provider";

export interface SovereigntyRelations {
  readonly relations: ReadonlyMap<number, DiplomacyRelation>;
  readonly personalized: boolean;
}

interface LoadedSovereignty {
  readonly characterId: number | null;
  readonly value: SovereigntyRelations | null;
}

const noSubscription = () => () => undefined;
const noRevision = () => 0;

/**
 * The standing relation to the holder of every held system, loaded from the DiplomacyApiProvider
 * while `enabled` is true (the dock is open). Null while disabled, loading or after any failure.
 * Asks again when the character's standing is read or lost, and when `characterId` changes (login,
 * logout, or switching character), which drops the previous character's relations immediately. An
 * answer that arrives after the dock closed, the character changed, or the component went away is
 * dropped.
 */
export function useSovereignty(
  enabled: boolean,
  characterId: number | null,
): SovereigntyRelations | null {
  const api = useDiplomacyApi();
  const standingRevision = useSyncExternalStore(
    api.subscribeToStanding ?? noSubscription,
    api.getStandingRevision ?? noRevision,
  );
  const [loaded, setLoaded] = useState<LoadedSovereignty | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void api
      .sovereignty(characterId)
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        setLoaded({
          characterId,
          value:
            result?.kind === "ok"
              ? {
                  relations: new Map(
                    result.value.systems.map(({ systemId, relation }) => [systemId, relation]),
                  ),
                  personalized: result.value.personalized,
                }
              : null,
        });
      });
    return () => {
      current = false;
    };
  }, [api, enabled, characterId, standingRevision]);

  return enabled && loaded?.characterId === characterId ? loaded.value : null;
}
