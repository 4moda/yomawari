import { useEffect, useState } from "react";
import { useJumpBridgesApi } from "../providers/jump-bridges-api.provider";

/** The same empty list every time, so a map that depends on it is not redrawn for nothing. */
const NONE: readonly [number, number][] = [];

/**
 * The logged-in character's Ansiblex jump bridges as pairs of system ids, loaded from the
 * JumpBridgesApiProvider. `characterId` names the request: a new one loads again, null (logged
 * out, or not known yet) loads nothing. The map never waits for this: while loading, and after
 * any failure (a 401 included), the answer is an empty list. An answer that arrives after the
 * character changed or the component went away is dropped.
 */
export function useJumpBridges(characterId: number | null): readonly [number, number][] {
  const api = useJumpBridgesApi();
  const [loaded, setLoaded] = useState<{
    characterId: number;
    pairs: readonly [number, number][];
  } | null>(null);

  useEffect(() => {
    if (characterId === null) return;
    let current = true;
    void api
      .get(characterId)
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        setLoaded(
          result?.kind === "ok"
            ? {
                characterId,
                pairs: result.value.bridges.map(({ from, to }): [number, number] => [
                  from.id,
                  to.id,
                ]),
              }
            : null,
        );
      });
    return () => {
      current = false;
    };
  }, [api, characterId]);

  return loaded !== null && loaded.characterId === characterId ? loaded.pairs : NONE;
}
