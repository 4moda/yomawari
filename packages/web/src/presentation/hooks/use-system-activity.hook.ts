import type { SystemActivityDto, SystemKillsResponse } from "@yomawari/shared/activity";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActivityApi, KillReportUpdate } from "../../application/activity-api.port";
import type { ApiResult } from "../../application/api-result.port";
import { useActivityApi } from "../providers/activity-api.provider";

export type SystemDataState<T> =
  | { readonly status: "loading" }
  /** `stale`: loading it again failed, so this is an earlier answer. */
  | { readonly status: "ok"; readonly value: T; readonly stale?: boolean }
  | { readonly status: "failed" };

export type SystemStats = Pick<
  SystemActivityDto,
  "shipJumps" | "shipKills" | "podKills" | "npcKills"
>;

/** HTTP fallback cadence while the shared stream or the selected history is unavailable. */
const REFRESH_MS = 60_000;
/** How often to look whether a reload is due. */
const CHECK_MS = 10_000;
const LOADING = { status: "loading" } as const;
const NO_ACTIVITY: SystemStats = { shipJumps: 0, shipKills: 0, podKills: 0, npcKills: 0 };

/**
 * A number that goes up every `REFRESH_MS` while the tab is visible. A tab that was hidden for longer
 * catches up as soon as it shows again.
 */
function useRefreshCount(systemId: number, live: boolean): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (live) return;
    let last = Date.now();
    const refreshWhenDue = () => {
      if (document.hidden || Date.now() - last < REFRESH_MS) return;
      last = Date.now();
      setCount((previous) => previous + 1);
    };
    const timer = setInterval(refreshWhenDue, CHECK_MS);
    document.addEventListener("visibilitychange", refreshWhenDue);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWhenDue);
    };
  }, [systemId, live]);

  return count;
}

/**
 * One answer for the selected system. It loads again when the system or `refresh` changes, and an
 * answer that arrives after that is dropped. While the same system loads again, the last answer
 * stays; when that fails, it stays marked `stale`.
 */
function useSystemData<T>(
  systemId: number,
  load: (api: ActivityApi, systemId: number) => Promise<ApiResult<T>>,
  refresh = 0,
  settled?: (failed: boolean) => void,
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
        settled?.(result?.kind !== "ok");
        setAnswer((previous) => {
          if (result?.kind === "ok") {
            if (
              previous?.systemId === systemId &&
              previous.state.status === "ok" &&
              !previous.state.stale &&
              previous.state.value === result.value
            )
              return previous;
            return { systemId, state: { status: "ok", value: result.value } };
          }
          return previous?.systemId === systemId && previous.state.status === "ok"
            ? { systemId, state: { ...previous.state, stale: true } }
            : { systemId, state: { status: "failed" } };
        });
      });
    return () => {
      current = false;
    };
  }, [api, load, systemId, refresh, settled]);

  return answer?.systemId === systemId ? answer.state : LOADING;
}

// A system that is not in the activity list had nothing happen in the last hour.
async function loadStats(api: ActivityApi, systemId: number): Promise<ApiResult<SystemStats>> {
  const result = await api.systems();
  if (result.kind !== "ok") return result;
  const found = result.value.systemActivities.find((entry) => entry.systemId === systemId);
  return { kind: "ok", value: found ?? NO_ACTIVITY };
}

/**
 * The last hour's statistics and the latest killmails of a system, each loading on its own. The
 * healthy shared stream updates the list locally; HTTP polls only when that stream is unavailable.
 */
export function useSystemActivity(systemId: number, liveKills?: KillReportUpdate["systemKills"]) {
  const loadedSystem = useRef<{ id: number; refresh: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const refresh = useRefreshCount(systemId, liveKills !== undefined && !failed);
  const loadKills = useCallback(
    async (api: ActivityApi, id: number): Promise<ApiResult<SystemKillsResponse>> => {
      const fresh = loadedSystem.current?.id !== id || loadedSystem.current.refresh !== refresh;
      loadedSystem.current = liveKills === undefined ? null : { id, refresh };
      return liveKills === undefined ? api.systemKills(id) : liveKills(id, fresh);
    },
    [liveKills, refresh],
  );
  return {
    stats: useSystemData(systemId, loadStats),
    kills: useSystemData(systemId, loadKills, refresh, setFailed),
  };
}
