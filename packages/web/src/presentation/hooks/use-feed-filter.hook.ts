import { useCallback, useState } from "react";
import {
  DEFAULT_FEED_FILTER,
  FEED_MAX_JUMPS,
  type FeedFilter,
} from "../../domain/report-feed.service";

const KEY = "yomawari.feed-filter";

/** What was stored, with the default for each choice that is missing or no longer offered. */
function remembered(): FeedFilter {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (typeof stored !== "object" || stored === null) return DEFAULT_FEED_FILTER;
    const { sort, kind: storedKind, maxJumps, characterId } = stored as Record<string, unknown>;
    // Browsers that chose the killmails before issue #141 have them stored as "zkillboard".
    const kind = storedKind === "zkillboard" ? "killmail" : storedKind;
    return {
      sort: sort === "newest" || sort === "nearest" ? sort : DEFAULT_FEED_FILTER.sort,
      kind:
        kind === "all" || kind === "killmail" || kind === "intel" ? kind : DEFAULT_FEED_FILTER.kind,
      maxJumps:
        maxJumps === null || FEED_MAX_JUMPS.includes(maxJumps as number)
          ? (maxJumps as number | null)
          : DEFAULT_FEED_FILTER.maxJumps,
      characterId: typeof characterId === "number" ? characterId : null,
    };
  } catch {
    // A browser that refuses localStorage, or something else under the key.
    return DEFAULT_FEED_FILTER;
  }
}

/** The feed's sort and filters, remembered in the browser. */
export function useFeedFilter(): [FeedFilter, (filter: FeedFilter) => void] {
  const [filter, setFilter] = useState(remembered);
  const change = useCallback((next: FeedFilter) => {
    setFilter(next);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Not remembered.
    }
  }, []);
  return [filter, change];
}
