import { useRef, type MouseEvent, type PointerEvent } from "react";

/**
 * Handlers for a modal dialog that call back on a click on its backdrop. Such a click has the
 * dialog itself as its target, and so has one whose press and release are on different sides of
 * the dialog's edge. Both must be on the backdrop, so that a text selection dragged out of or into
 * the dialog does not count.
 */
export function useClickBeside(onClickBeside: (dialog: HTMLDialogElement) => void) {
  const pressedBeside = useRef(false);
  return {
    onPointerDown: (event: PointerEvent<HTMLDialogElement>) => {
      pressedBeside.current = event.target === event.currentTarget;
    },
    onPointerUp: (event: PointerEvent<HTMLDialogElement>) => {
      pressedBeside.current &&= event.target === event.currentTarget;
    },
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      if (pressedBeside.current && event.target === event.currentTarget)
        onClickBeside(event.currentTarget);
    },
  };
}
