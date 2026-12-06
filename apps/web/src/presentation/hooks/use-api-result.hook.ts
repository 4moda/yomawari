import { useEffect, useState } from "react";
import type { ApiErrorCode } from "@yomawari/shared/api-error";
import type { ApiResult, MapApi } from "../../application/map-api.port";
import { useMapApi } from "../providers/map-api.provider";

export type LoadState<T> =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "error"; readonly code: ApiErrorCode };

const IDLE = { status: "idle" } as const;
const LOADING = { status: "loading" } as const;

/**
 * Loads one API result. `key` names the request: a new key loads again, null loads nothing.
 * `load` is read only when the key changes, so it may be a new function on every render.
 * An answer that arrives after the key has changed is dropped.
 */
export function useApiResult<T>(
  key: string | null,
  load: (api: MapApi) => Promise<ApiResult<T>>,
): LoadState<T> {
  const api = useMapApi();
  const [answer, setAnswer] = useState<{ key: string; state: LoadState<T> } | null>(null);

  useEffect(() => {
    if (key === null) return;
    let current = true;
    void load(api).then((result) => {
      if (!current) return;
      const state: LoadState<T> =
        result.kind === "ok"
          ? { status: "ok", value: result.value }
          : { status: "error", code: result.code };
      setAnswer({ key, state });
    });
    return () => {
      current = false;
    };
  }, [api, key]); // not `load`: the key names the request

  if (key === null) return IDLE;
  return answer?.key === key ? answer.state : LOADING;
}
