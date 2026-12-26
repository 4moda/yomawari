import type { JumpBridgesResponse } from "@yomawari/shared/jump-bridges";
import { useEffect, useState } from "react";
import { useJumpBridgesApi } from "../providers/jump-bridges-api.provider";

export interface JumpBridges {
  /** `failed`: not read or not brought up to date, so a link may be missing. */
  readonly status: "loading" | "ok" | "failed";
  readonly pairs: readonly [number, number][];
}

/** The same object every time, so a map that depends on it is not redrawn for nothing. */
const LOADING: JumpBridges = { status: "loading", pairs: [] };

/** Load saved links immediately, then sync only when the server says it is due. */
export function useJumpBridges(characterId: number | null): JumpBridges {
  const api = useJumpBridgesApi();
  const [loaded, setLoaded] = useState<{
    characterId: number;
    bridges: JumpBridges;
  } | null>(null);

  useEffect(() => {
    if (characterId === null) return;
    let current = true;
    const load = async (id: number) => {
      const saved = await api.get(id).catch(() => null);
      // StrictMode discards its first effect before this point. Never start a stale sync.
      if (!current) return;
      const show = (value: JumpBridgesResponse, status: JumpBridges["status"]) => {
        if (!current) return;
        const pairs = value.bridges.map(({ from, to }): [number, number] => [from, to]);
        setLoaded({ characterId: id, bridges: { status, pairs } });
      };
      if (saved?.kind !== "ok") {
        show({ bridges: [] }, "failed");
        return;
      }
      const syncs = api.sync !== undefined && saved.value.syncDue === true;
      show(saved.value, syncs ? "loading" : "ok");
      if (!syncs) return;
      const synced = await api.sync?.(id).catch(() => null);
      if (synced?.kind === "ok") show(synced.value, "ok");
      else show(saved.value, "failed");
    };
    void load(characterId);
    return () => {
      current = false;
    };
  }, [api, characterId]);

  return loaded !== null && loaded.characterId === characterId ? loaded.bridges : LOADING;
}
