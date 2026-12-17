import type { DiplomacyRelation } from "@yomawari/shared/diplomacy";
import { useEffect, useState } from "react";
import { useDiplomacyApi } from "../providers/diplomacy-api.provider";

/** The same empty map every time, so a map that depends on it is not redrawn for nothing. */
const EMPTY: ReadonlyMap<number, DiplomacyRelation> = new Map();

export type SovereigntyState =
  | { readonly status: "idle"; readonly relations: ReadonlyMap<number, DiplomacyRelation> }
  | { readonly status: "loading"; readonly relations: ReadonlyMap<number, DiplomacyRelation> }
  | {
      readonly status: "ok";
      readonly relations: ReadonlyMap<number, DiplomacyRelation>;
      readonly personalized: boolean;
    }
  | { readonly status: "failed"; readonly relations: ReadonlyMap<number, DiplomacyRelation> };

const IDLE: SovereigntyState = { status: "idle", relations: EMPTY };
const LOADING: SovereigntyState = { status: "loading", relations: EMPTY };

interface LoadedSovereignty {
  readonly characterId: number | null;
  readonly state: Extract<SovereigntyState, { status: "ok" | "failed" }>;
}

/**
 * Sovereignty standing relations for the universe map, loaded from the DiplomacyApiProvider while
 * `enabled` is true (sovereignty colour mode). Re-fetches when `characterId` changes (login,
 * logout, or switching character), dropping the previous character's relations immediately.
 * While loading or after any failure, `relations` is an empty map so the map keeps drawing.
 * An answer that arrives after the mode closed, the character changed, or the component went away
 * is dropped.
 */
export function useSovereignty(enabled: boolean, characterId: number | null): SovereigntyState {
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
        if (result?.kind === "ok") {
          setLoaded({
            characterId,
            state: {
              status: "ok",
              relations: new Map(
                result.value.systems.map(({ systemId, relation }) => [systemId, relation]),
              ),
              personalized: result.value.personalized,
            },
          });
        } else {
          setLoaded({
            characterId,
            state: { status: "failed", relations: EMPTY },
          });
        }
      });
    return () => {
      current = false;
    };
  }, [api, enabled, characterId]);

  if (!enabled) return IDLE;
  return loaded !== null && loaded.characterId === characterId ? loaded.state : LOADING;
}
