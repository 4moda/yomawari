import { useCallback, useEffect, useRef, useState } from "react";
import type { CardPlacement } from "../../domain/hover-card-placement.service";

/** How long the pointer rests on a system before its card shows, in ms. */
export const HOVER_DELAY_MS = 300;

export interface HoveredSystem {
  readonly id: number;
  readonly place: CardPlacement;
}

/**
 * Which system's card is shown. `point` asks for one after a short delay (the pointer), `show` at
 * once (the keyboard focus) and `hide` takes it away. Moving within the same system changes
 * nothing, so the pointer does not render anything as it moves.
 */
export function useMapHover() {
  const [shown, setShown] = useState<HoveredSystem | null>(null);
  const wanted = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const visible = useRef(false);

  // Only a change reaches React: hiding nothing renders nothing, so gestures stay free of renders.
  const put = useCallback((system: HoveredSystem | null) => {
    if (system === null && !visible.current) return;
    visible.current = system !== null;
    setShown(system);
  }, []);
  const hide = useCallback(() => {
    clearTimeout(timer.current);
    wanted.current = null;
    put(null);
  }, [put]);
  const show = useCallback(
    (system: HoveredSystem) => {
      clearTimeout(timer.current);
      wanted.current = system.id;
      put(system);
    },
    [put],
  );
  const point = useCallback(
    (system: HoveredSystem) => {
      if (wanted.current === system.id) return;
      clearTimeout(timer.current);
      wanted.current = system.id;
      put(null);
      timer.current = setTimeout(() => {
        put(system);
      }, HOVER_DELAY_MS);
    },
    [put],
  );
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  return { shown, point, show, hide };
}
