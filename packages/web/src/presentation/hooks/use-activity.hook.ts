import type { SystemActivityDto } from "@yomawari/shared/activity";
import { useEffect, useState } from "react";
import type { ActivityApi } from "../../application/activity-api.port";
import { useActivityApi } from "../providers/activity-api.provider";

/** The same empty map every time, so a map that depends on it is not redrawn for nothing. */
const EMPTY: ReadonlyMap<number, SystemActivityDto> = new Map();

export type ActivityState =
  | { readonly status: "idle"; readonly bySystemId: ReadonlyMap<number, SystemActivityDto> }
  | { readonly status: "loading"; readonly bySystemId: ReadonlyMap<number, SystemActivityDto> }
  | {
      readonly status: "ok";
      readonly bySystemId: ReadonlyMap<number, SystemActivityDto>;
      readonly observedAt: string | null;
    }
  | { readonly status: "failed"; readonly bySystemId: ReadonlyMap<number, SystemActivityDto> };

const IDLE: ActivityState = { status: "idle", bySystemId: EMPTY };
const LOADING: ActivityState = { status: "loading", bySystemId: EMPTY };

interface LoadedActivity {
  readonly api: ActivityApi;
  readonly state: Extract<ActivityState, { status: "ok" | "failed" }>;
}

/**
 * Per-system activity statistics for the universe map, loaded from the ActivityApiProvider while
 * `enabled` is true (activity colour mode). While loading or after any failure, `bySystemId` is an
 * empty map so the map keeps drawing. An answer that arrives after the mode closed or the
 * component went away is dropped.
 */
export function useActivity(enabled: boolean): ActivityState {
  const api = useActivityApi();
  const [loaded, setLoaded] = useState<LoadedActivity | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void api
      .systems()
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        if (result?.kind === "ok") {
          setLoaded({
            api,
            state: {
              status: "ok",
              bySystemId: new Map(
                result.value.systemActivities.map((entry) => [entry.systemId, entry]),
              ),
              observedAt: result.value.systemActivities[0]?.observedAt ?? null,
            },
          });
        } else {
          setLoaded({
            api,
            state: { status: "failed", bySystemId: EMPTY },
          });
        }
      });
    return () => {
      current = false;
    };
  }, [api, enabled]);

  if (!enabled) return IDLE;
  return loaded !== null && loaded.api === api ? loaded.state : LOADING;
}
