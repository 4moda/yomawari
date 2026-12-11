import { useCallback, useState } from "react";

const KEY = "yomawari.follow-player";

// A browser that refuses localStorage (blocked storage, a full quota) just does not remember.
function remembered(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

/** Whether the map follows the character, remembered in the browser. On until switched off. */
export function useFollowPlayer(): [boolean, (follow: boolean) => void] {
  const [following, setFollowing] = useState(remembered);
  const change = useCallback((follow: boolean) => {
    setFollowing(follow);
    try {
      window.localStorage.setItem(KEY, follow ? "on" : "off");
    } catch {
      // Not remembered.
    }
  }, []);
  return [following, change];
}
