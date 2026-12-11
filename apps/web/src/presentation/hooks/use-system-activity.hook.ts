import type { SystemActivityDto, SystemKillsResponse } from "@yomawari/shared/activity";
import { useEffect, useState } from "react";
import type { ActivityApi } from "../../application/activity-api.port";
import type { ApiResult } from "../../application/map-api.port";
import { useActivityApi } from "../providers/activity-api.provider";

export type SystemDataState<T> =
  | { readonly status: "loading" }
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "failed" };

export type SystemStats = Pick<
  SystemActivityDto,
  "shipJumps" | "shipKills" | "podKills" | "npcKills"
>;

const LOADING = { status: "loading" } as const;
const NO_ACTIVITY: SystemStats = { shipJumps: 0, shipKills: 0, podKills: 0, npcKills: 0 };

/**
 * One answer for the selected system. It loads again when the system changes, and an answer that
 * arrives after that is dropped.
 */
function useSystemData<T>(
  systemId: number,
  load: (api: ActivityApi, systemId: number) => Promise<ApiResult<T>>,
): SystemDataState<T> {
  const api = useActivityApi();
  const [answer, setAnswer] = useState<{ systemId: number; state: SystemDataState<T> } | null>(
    null,
  );

  useEffect(() => {
    let current = true;
    void load(api, systemId)
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        setAnswer({
          systemId,
          state:
            result?.kind === "ok" ? { status: "ok", value: result.value } : { status: "failed" },
        });
      });
    return () => {
      current = false;
    };
  }, [api, load, systemId]);

  return answer?.systemId === systemId ? answer.state : LOADING;
}

// A system that is not in the activity list had nothing happen in the last hour.
async function loadStats(api: ActivityApi, systemId: number): Promise<ApiResult<SystemStats>> {
  const result = await api.systems();
  if (result.kind !== "ok") return result;
  const found = result.value.systems.find((entry) => entry.systemId === systemId);
  return { kind: "ok", value: found ?? NO_ACTIVITY };
}

function loadKills(api: ActivityApi, systemId: number): Promise<ApiResult<SystemKillsResponse>> {
  return api.systemKills(systemId);
}

/** The last hour's statistics and the latest killmails of a system, each loading on its own. */
export function useSystemActivity(systemId: number) {
  return {
    stats: useSystemData(systemId, loadStats),
    kills: useSystemData(systemId, loadKills),
  };
}
