import { Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ButtonGroup } from "../atoms/button-group.component";
import { IconButton } from "../atoms/icon-button.component";
import styles from "./map-search.module.scss";
import { SystemSearch, type SystemSearchProps } from "./system-search.component";

/** Where "/" is a character to type, or belongs to what is open there. */
const TAKES_THE_KEY = "input, textarea, select, [contenteditable], [role=menu], [role=dialog]";

/**
 * The system search as a button among the map's controls: the button, or "/" while `shortcut`, opens
 * the name box beside it, focused. Esc, the button, a pick and a press elsewhere (a click or the start
 * of a pan of the map) close it.
 */
export function MapSearch({
  shortcut,
  onPick,
  onTextChange,
  ...search
}: SystemSearchProps & { shortcut: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // The next opening starts empty.
  const dismiss = useCallback(() => {
    setOpen(false);
    onTextChange("");
  }, [onTextChange]);
  // The focus goes back to the button, as the box goes away.
  const close = () => {
    dismiss();
    button.current?.focus();
  };

  // A press elsewhere takes the focus where it lands. Caught on the way down, as the map's zoom
  // stops the events of its own.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) dismiss();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, dismiss]);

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
      ref={root}
      className={styles.search}
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.preventDefault();
        close();
      }}
    >
      <ButtonGroup>
        <IconButton
          ref={button}
          label={t("search.open")}
          aria-expanded={open}
          aria-keyshortcuts="/"
          title={t("search.openHint")}
          onClick={() => {
            if (open) close();
            else setOpen(true);
          }}
        >
          <Search size={18} aria-hidden="true" />
        </IconButton>
      </ButtonGroup>
      {open && (
        // The wheel here is for the list, not for the map's zoom (UniverseMap).
        <div ref={panel} className={styles.panel} data-keeps-wheel="">
          <SystemSearch
            {...search}
            onTextChange={onTextChange}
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
