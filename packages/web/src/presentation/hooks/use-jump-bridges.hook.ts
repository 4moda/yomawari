import type { JumpBridgesResponse } from "@yomawari/shared/jump-bridges";
import { useEffect, useState } from "react";
import { useJumpBridgesApi } from "../providers/jump-bridges-api.provider";

/** The same empty list every time, so a map that depends on it is not redrawn for nothing. */
const NONE: readonly [number, number][] = [];

/** Load saved links immediately, then refresh once per signed-in map session. */
export function useJumpBridges(characterId: number | null): readonly [number, number][] {
  const api = useJumpBridgesApi();
  const [loaded, setLoaded] = useState<{
    characterId: number;
    pairs: readonly [number, number][];
  } | null>(null);

  useEffect(() => {
    if (characterId === null) return;
    let current = true;
    const load = async (id: number) => {
      const saved = await api.get(id).catch(() => null);
      // StrictMode discards its first effect before this point. Never start a stale sync.
      if (!current) return;
      const show = (value: JumpBridgesResponse) => {
        if (!current) return;
        setLoaded({
          characterId: id,
          pairs: value.bridges.map(({ from, to }): [number, number] => [from, to]),
        });
      };
      if (saved?.kind === "ok") show(saved.value);
      if (!api.sync || (saved?.kind === "error" && saved.code === "unauthorized")) return;
      const synced = await api.sync(id).catch(() => null);
      if (synced?.kind === "ok") show(synced.value);
    };
    void load(characterId);
    return () => {
      current = false;
    };
  }, [api, characterId]);

  return loaded !== null && loaded.characterId === characterId ? loaded.pairs : NONE;
}
