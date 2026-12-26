import { useCallback, useState } from "react";

const KEY = "yomawari.shown-character";

// A browser that refuses localStorage (blocked storage, a full quota) just does not remember.
function remembered(): number | null {
  try {
    return Number(window.localStorage.getItem(KEY)) || null;
  } catch {
    return null;
  }
}

/**
 * Which of the browser's characters the map, the feed and the alerts are for, remembered in the
 * browser; null for all of them, which is also what a character that has gone gives.
 */
export function useShownCharacter(
  characterIds: readonly number[],
): [number | null, (characterId: number | null) => void] {
  const [chosen, setChosen] = useState(remembered);
  const change = useCallback((characterId: number | null) => {
    setChosen(characterId);
    try {
      if (characterId === null) window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, String(characterId));
    } catch {
      // Not remembered.
    }
  }, []);
  return [chosen !== null && characterIds.includes(chosen) ? chosen : null, change];
}
