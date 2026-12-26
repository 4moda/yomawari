import { useCallback, useState } from "react";

const KEY = "yomawari.follow-player";

// "off", "on" for the main character, or the ID of an added one. A browser that refuses
// localStorage (blocked storage, a full quota) just does not remember.
function remembered(): string {
  try {
    return window.localStorage.getItem(KEY) ?? "on";
  } catch {
    return "on";
  }
}

/**
 * Whom of the characters (the main one first) the map follows, remembered in the browser; null for
 * nobody, which is also what a character that has gone gives. The main one until chosen otherwise.
 */
export function useFollowPlayer(
  characterIds: readonly number[],
): [number | null, (characterId: number | null) => void] {
  const [chosen, setChosen] = useState(remembered);
  const [mainId = null] = characterIds;
  const change = useCallback(
    (characterId: number | null) => {
      const next =
        characterId === null ? "off" : characterId === mainId ? "on" : String(characterId);
      setChosen(next);
      try {
        window.localStorage.setItem(KEY, next);
      } catch {
        // Not remembered.
      }
    },
    [mainId],
  );
  const followed =
    chosen === "on" ? mainId : (characterIds.find((id) => String(id) === chosen) ?? null);
  return [followed, change];
}
