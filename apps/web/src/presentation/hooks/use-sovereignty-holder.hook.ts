import type { SovereigntyHolderDto } from "@yomawari/shared/diplomacy";
import { useEffect, useState } from "react";
import { useDiplomacyApi } from "../providers/diplomacy-api.provider";

/**
 * The alliance that holds a system, while `enabled`. Null while it loads, when it cannot be read and
 * when no alliance holds the system: the line then only says the standing.
 */
export function useSovereigntyHolder(
  systemId: number,
  enabled: boolean,
): SovereigntyHolderDto | null {
  const api = useDiplomacyApi();
  const [loaded, setLoaded] = useState<{
    systemId: number;
    holder: SovereigntyHolderDto | null;
  } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void api
      .holder(systemId)
      .catch(() => null)
      .then((result) => {
        if (current && result?.kind === "ok") {
          setLoaded({ systemId, holder: result.value.holder });
        }
      });
    return () => {
      current = false;
    };
  }, [api, systemId, enabled]);

  return enabled && loaded?.systemId === systemId ? loaded.holder : null;
}
