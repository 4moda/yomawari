import type { GangDto } from "@yomawari/shared/threat";
import { useEffect, useState } from "react";
import type { ThreatApi } from "../../application/threat-api.port";
import { useThreatApi } from "../providers/threat-api.provider";

/** The same empty list every time, so a map that depends on it is not redrawn for nothing. */
const EMPTY: readonly GangDto[] = [];

export type GangsState =
  | { readonly status: "idle"; readonly gangs: readonly GangDto[] }
  | { readonly status: "loading"; readonly gangs: readonly GangDto[] }
  | { readonly status: "ok"; readonly gangs: readonly GangDto[]; readonly observedAt: string }
  | { readonly status: "failed"; readonly gangs: readonly GangDto[] };

const IDLE: GangsState = { status: "idle", gangs: EMPTY };
const LOADING: GangsState = { status: "loading", gangs: EMPTY };

interface LoadedGangs {
  readonly api: ThreatApi;
  readonly characterId: number | null;
  readonly state: Extract<GangsState, { status: "ok" | "failed" }>;
}

/**
 * Active gangs for the universe map, loaded from the ThreatApiProvider ONLY while `enabled` is
 * true (threats colour mode). While loading or after any failure, `gangs` is an empty list so the
 * map keeps drawing. An answer that arrives after the mode closed or the component went away is
 * dropped. The answer depends on who is logged in (their intel and friends), so it is asked again
 * when `characterId` changes, and another login's gangs are not shown.
 */
export function useGangs(enabled: boolean, characterId: number | null): GangsState {
  const api = useThreatApi();
  const [loaded, setLoaded] = useState<LoadedGangs | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void api
      .gangs(characterId ?? undefined)
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        if (result?.kind === "ok") {
          setLoaded({
            api,
            characterId,
            state: {
              status: "ok",
              gangs: result.value.gangs,
              observedAt: result.value.observedAt,
            },
          });
        } else {
          setLoaded({ api, characterId, state: { status: "failed", gangs: EMPTY } });
        }
      });
    return () => {
      current = false;
    };
  }, [api, enabled, characterId]);

  if (!enabled) return IDLE;
  return loaded !== null && loaded.api === api && loaded.characterId === characterId
    ? loaded.state
    : LOADING;
}
