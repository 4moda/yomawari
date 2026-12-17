import { type RefObject, useEffect, useState } from "react";

const SECOND_MS = 1000;

/** One timer for each window that shows ages, and those to tell each second. */
const clocks = new Map<Window, { readonly ticks: Set<() => void>; readonly timer: number }>();

/** Calls `tick` each second until the returned function is called. */
function everySecond(view: Window, tick: () => void): () => void {
  let clock = clocks.get(view);
  if (clock === undefined) {
    const ticks = new Set<() => void>();
    const timer = view.setInterval(() => {
      for (const each of ticks) each();
    }, SECOND_MS);
    clock = { ticks, timer };
    clocks.set(view, clock);
  }
  const { ticks, timer } = clock;
  ticks.add(tick);
  return () => {
    ticks.delete(tick);
    if (ticks.size > 0) return;
    view.clearInterval(timer);
    clocks.delete(view);
  };
}

/**
 * The time, again each second. The timer is that of the window the element is in: a window of its
 * own stays on time while the main tab is hidden and its timers are slowed down.
 */
export function useNow(element: RefObject<Element | null>): number {
  const [now, setNow] = useState(Date.now);
  useEffect(
    () =>
      everySecond(element.current?.ownerDocument.defaultView ?? window, () => {
        setNow(Date.now());
      }),
    [element],
  );
  return now;
}
