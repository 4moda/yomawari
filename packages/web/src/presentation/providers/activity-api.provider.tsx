import { createContext, useContext, type ReactNode } from "react";
import type { ActivityApi } from "../../application/activity-api.port";

const ActivityApiContext = createContext<ActivityApi | null>(null);

/** Gives every component below it the activity API. main.tsx passes the HTTP client; specs a fake. */
export function ActivityApiProvider({ api, children }: { api: ActivityApi; children: ReactNode }) {
  return <ActivityApiContext value={api}>{children}</ActivityApiContext>;
}

/** The activity API from the nearest ActivityApiProvider. Throws without one. */
export function useActivityApi(): ActivityApi {
  const api = useContext(ActivityApiContext);
  if (api === null) throw new Error("useActivityApi needs an ActivityApiProvider above it");
  return api;
}
