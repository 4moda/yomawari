import { useEffect } from "react";

/** Where a paste means what it says: what is typed into, and any dialog. */
const OWN_PASTE =
  "input, textarea, select, dialog, [contenteditable]:not([contenteditable='false'])";

/**
 * Hands over the text pasted anywhere else on the page (Ctrl+V), while `enabled`. The paste event
 * carries the text, so no clipboard permission is needed.
 */
export function usePasteText(enabled: boolean, onText: (text: string) => void): void {
  useEffect(() => {
    if (!enabled) return;
    const listen = (event: ClipboardEvent) => {
      if (event.target instanceof Element && event.target.closest(OWN_PASTE)) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (text.trim() === "") return;
      event.preventDefault();
      onText(text);
    };
    document.addEventListener("paste", listen);
    return () => {
      document.removeEventListener("paste", listen);
    };
  }, [enabled, onText]);
}
