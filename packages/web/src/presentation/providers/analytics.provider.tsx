import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import type {
  Analytics,
  AnalyticsChoice,
  AnalyticsProblem,
} from "../../application/analytics.port";

const AnalyticsContext = createContext<Analytics | null>(null);

/** Without one (the local edition, the static home page), nothing is counted and nobody is asked. */
export function AnalyticsProvider({
  analytics,
  children,
}: {
  readonly analytics: Analytics | null;
  readonly children: ReactNode;
}) {
  return <AnalyticsContext value={analytics}>{children}</AnalyticsContext>;
}

export function useAnalytics(): Analytics | null {
  return useContext(AnalyticsContext);
}

/** Counts the problem while `failed` is true. */
export function useCountProblem(problem: AnalyticsProblem, failed: boolean): void {
  const analytics = useAnalytics();
  useEffect(() => {
    if (failed) analytics?.countProblem(problem);
  }, [analytics, problem, failed]);
}

const never = () => () => undefined;

/** The visitor's answer, or "unknown" without analytics and while the static HTML is taken over. */
export function useAnalyticsChoice(): AnalyticsChoice | "unknown" {
  const analytics = useAnalytics();
  return useSyncExternalStore<AnalyticsChoice | "unknown">(
    analytics?.subscribe ?? never,
    () => (analytics === null ? "unknown" : analytics.choice()),
    () => "unknown",
  );
}
