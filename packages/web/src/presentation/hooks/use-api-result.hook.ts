import { useEffect, useState } from "react";
import type { ApiErrorCode } from "@yomawari/shared/api-error";
import type { ApiResult } from "../../application/api-result.port";
import type { MapApi } from "../../application/map-api.port";
import { useMapApi } from "../providers/map-api.provider";

export type LoadState<T> =
  | { readonly status: "idle" }
  /** `last` is the latest value loaded for an earlier key, so a list need not flicker. */
  | { readonly status: "loading"; readonly last: T | null }
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "error"; readonly code: ApiErrorCode };

const IDLE = { status: "idle" } as const;

/**
 * Loads one API result. `key` names the request: a new key loads again, null loads nothing.
 * `load` is read only when the key changes, so it may be a new function on every render.
 * An answer that arrives after the key has changed is dropped; a rejection counts as `internal`.
 */
export function useApiResult<T>(
  key: string | null,
  load: (api: MapApi) => Promise<ApiResult<T>>,
): LoadState<T> {
  const api = useMapApi();
  const [answer, setAnswer] = useState<{ key: string; state: LoadState<T> } | null>(null);
  const [last, setLast] = useState<T | null>(null);

  useEffect(() => {
    if (key === null) return;
    let current = true;
    void load(api)
      .catch((): ApiResult<T> => ({ kind: "error", code: "internal" }))
      .then((result) => {
        if (!current) return;
        if (result.kind === "ok") {
          setAnswer({ key, state: { status: "ok", value: result.value } });
          setLast(result.value);
        } else {
          setAnswer({ key, state: { status: "error", code: result.code } });
        }
      });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key names the request
  }, [api, key]);

  if (key === null) return IDLE;
  return answer?.key === key ? answer.state : { status: "loading", last };
}
