import { type RefObject, useEffect } from "react";

/**
 * Calls `onPress` for a press outside the element while `active`. Caught on the way down, as the
 * map's zoom stops the events of its own.
 */
export function usePressOutside(
  element: RefObject<HTMLElement | null>,
  active: boolean,
  onPress: () => void,
) {
  useEffect(() => {
    if (!active) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !element.current?.contains(event.target)) onPress();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [element, active, onPress]);
}
