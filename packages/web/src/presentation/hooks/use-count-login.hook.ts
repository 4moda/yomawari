import { useEffect } from "react";
import { useAnalytics } from "../providers/analytics.provider";

const KEY = "yomawari.loggingIn";

/** Call it when the visitor leaves for the EVE login: a session alone does not tell a new login. */
export function loginStarted(): void {
  try {
    window.sessionStorage.setItem(KEY, "true");
  } catch {
    // The login is not counted.
  }
}

/** Counts a login once, when the visitor is back from EVE's page and logged in. */
export function useCountLogin(loggedIn: boolean): void {
  const analytics = useAnalytics();
  useEffect(() => {
    if (!loggedIn) return;
    try {
      if (window.sessionStorage.getItem(KEY) === null) return;
      window.sessionStorage.removeItem(KEY);
    } catch {
      return;
    }
    analytics?.count("login");
  }, [analytics, loggedIn]);
}
