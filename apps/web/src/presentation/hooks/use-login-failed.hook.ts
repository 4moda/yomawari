import { useEffect, useState } from "react";
import { AUTH_FAILED_QUERY } from "@yomawari/shared/auth";

/**
 * Whether the page was opened with `?login=failed` (the server's answer to a failed login).
 * The parameter is taken out of the address at once, so a reload or a bookmark does not show
 * the message again; `dismiss` hides it.
 */
export function useLoginFailed(): { failed: boolean; dismiss: () => void } {
  const [failed, setFailed] = useState(
    () =>
      new URLSearchParams(window.location.search).get(AUTH_FAILED_QUERY.name) ===
      AUTH_FAILED_QUERY.value,
  );

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(AUTH_FAILED_QUERY.name)) return;
    url.searchParams.delete(AUTH_FAILED_QUERY.name);
    window.history.replaceState(window.history.state, "", url);
  }, []);

  return {
    failed,
    dismiss: () => {
      setFailed(false);
    },
  };
}
