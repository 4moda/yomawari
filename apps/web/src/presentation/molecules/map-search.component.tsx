import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styles from "./map-search.module.scss";
import { SystemSearch, type SystemSearchProps } from "./system-search.component";

/** Where "/" is a character to type, or belongs to what is open there. */
const TAKES_THE_KEY = "input, textarea, select, [contenteditable], [role=menu], [role=dialog]";

/**
 * The system search as a button among the map's controls: the button, or "/" while `shortcut`, opens
 * the name box beside it, focused. Esc, the button and a pick close it.
 */
export function MapSearch({
  shortcut,
  onPick,
  ...search
}: SystemSearchProps & { shortcut: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // The next opening starts empty; the focus goes back to the button, as the box goes away.
  const close = () => {
    setOpen(false);
    search.onTextChange("");
    button.current?.focus();
  };

  useEffect(() => {
    if (!shortcut) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest(TAKES_THE_KEY)) return;
      event.preventDefault(); // or the "/" is typed into the box
      setOpen(true);
      panel.current?.querySelector("input")?.focus(); // already open
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [shortcut]);

  return (
    <div
      className={styles.search}
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.preventDefault();
        close();
      }}
    >
      <button
        ref={button}
        type="button"
        className={styles.button}
        aria-label={t("search.open")}
        aria-expanded={open}
        aria-keyshortcuts="/"
        title={t("search.openHint")}
        onClick={() => {
          if (open) close();
          else setOpen(true);
        }}
      >
        <Search size={18} aria-hidden="true" />
      </button>
      {open && (
        <div ref={panel} className={styles.panel}>
          <SystemSearch
            {...search}
            onPick={(system) => {
              close();
              onPick(system);
            }}
          />
        </div>
      )}
    </div>
  );
}
