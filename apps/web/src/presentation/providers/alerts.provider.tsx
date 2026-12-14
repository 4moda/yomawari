import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { AlertSound } from "../../application/alert-sound.port";
import type { PollTimer } from "../../application/poll-timer.port";

interface AlertTools {
  /** Keeps the polls going while the tab is hidden or minimised. */
  readonly timer: PollTimer;
  readonly sound: AlertSound;
}

const AlertsContext = createContext<AlertTools | null>(null);

/** Gives the enemy alerts their timer and sound. main.tsx passes the real ones; specs fakes. */
export function AlertsProvider({ timer, sound, children }: AlertTools & { children: ReactNode }) {
  const value = useMemo(() => ({ timer, sound }), [timer, sound]);
  return <AlertsContext value={value}>{children}</AlertsContext>;
}

/** The alert tools from the nearest AlertsProvider. Throws without one. */
export function useAlertTools(): AlertTools {
  const tools = useContext(AlertsContext);
  if (tools === null) throw new Error("useAlertTools needs an AlertsProvider above it");
  return tools;
}
