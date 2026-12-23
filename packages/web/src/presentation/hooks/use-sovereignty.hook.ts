import type { DiplomacyRelation } from "@yomawari/shared/diplomacy";
import { useEffect, useState } from "react";
import { useDiplomacyApi } from "../providers/diplomacy-api.provider";

export interface SovereigntyRelations {
  readonly relations: ReadonlyMap<number, DiplomacyRelation>;
  readonly personalized: boolean;
}

interface LoadedSovereignty {
  readonly characterId: number | null;
  readonly value: SovereigntyRelations | null;
}

/**
 * The standing relation to the holder of every held system, loaded from the DiplomacyApiProvider
 * while `enabled` is true (the dock is open). Null while disabled, loading or after any failure.
 * Re-fetches when `characterId` changes (login, logout, or switching character), dropping the
 * previous character's relations immediately. An answer that arrives after the dock closed, the
 * character changed, or the component went away is dropped.
 */
export function useSovereignty(
  enabled: boolean,
  characterId: number | null,
): SovereigntyRelations | null {
  const api = useDiplomacyApi();
  const [loaded, setLoaded] = useState<LoadedSovereignty | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void api
      .sovereignty()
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
  }, [api, enabled, characterId]);

  return enabled && loaded?.characterId === characterId ? loaded.value : null;
}
