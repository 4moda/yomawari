import { useCallback, useState } from "react";

const KEY = "yomawari.guide";

// A browser that refuses localStorage (blocked storage, a full quota) just does not remember.
function remembered(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "closed";
  } catch {
    return false;
  }
}

/** Whether the user closed the first-time guide, remembered in the browser; and closing it. */
export function useGuideClosed(): [boolean, () => void] {
  const [closed, setClosed] = useState(remembered);
  const close = useCallback(() => {
    setClosed(true);
    try {
      window.localStorage.setItem(KEY, "closed");
    } catch {
      // Not remembered.
    }
  }, []);
  return [closed, close];
}
