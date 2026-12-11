import type { ReactNode } from "react";
import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import { useNarrowWindow } from "../hooks/use-narrow-window.hook";
import styles from "./split-view.module.scss";

/** The information panel's width before the user changes it (and after a double click), in px. */
const PANEL_WIDTH = 420;
const PANEL_MIN_WIDTH = 300;
/** The map keeps room for its colour mode switch beside the zoom buttons. */
const MAIN_MIN_WIDTH = 420;
/** Smallest heights when stacked, in a narrow window. */
const MAIN_MIN_HEIGHT = 240;
const PANEL_MIN_HEIGHT = 200;

/**
 * localStorage that does nothing when the browser refuses it (blocked storage, a full quota): the
 * width is then just not remembered.
 */
const layoutStorage = {
  getItem(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Not remembered.
    }
  },
};

interface SplitViewTemplateProps {
  /** The left side, which takes the room the panel leaves. */
  main: ReactNode;
  /** The panel's upper part, as tall as the room left; it scrolls its own content. */
  panelTop: ReactNode;
  /** The panel's lower part, below a line; as tall as its content, up to half the panel. */
  panelBottom: ReactNode;
  panelLabel: string;
  separatorLabel: string;
}

/**
 * Two panes with a separator to drag (or move with the arrow keys, Home and End): the main area
 * and an information panel on its right. In a narrow window the panel goes below. The width is
 * remembered in the browser (ADR 0013). Layout only, no data.
 */
export function SplitViewTemplate({
  main,
  panelTop,
  panelBottom,
  panelLabel,
  separatorLabel,
}: SplitViewTemplateProps) {
  const narrow = useNarrowWindow();
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "yomawari.split-view",
    storage: layoutStorage,
    // Not when the window changes size: that would forget the width the user chose.
    onlySaveAfterUserInteractions: true,
  });

  return (
    <div className={styles.split}>
      <Group
        orientation={narrow ? "vertical" : "horizontal"}
        // Only the width is remembered: the stacked layout neither uses nor saves it.
        {...(narrow || defaultLayout === undefined ? {} : { defaultLayout })}
        {...(narrow ? {} : { onLayoutChanged })}
      >
        <Panel
          id="main"
          className={styles.main ?? ""}
          minSize={narrow ? MAIN_MIN_HEIGHT : MAIN_MIN_WIDTH}
        >
          {main}
        </Panel>
        <Separator className={styles.separator ?? ""} aria-label={separatorLabel} />
        <Panel
          id="panel"
          className={styles.side ?? ""}
          defaultSize={narrow ? "50%" : PANEL_WIDTH}
          minSize={narrow ? PANEL_MIN_HEIGHT : PANEL_MIN_WIDTH}
          // The panel keeps its width when the window changes size; the map takes the difference.
          groupResizeBehavior={narrow ? "preserve-relative-size" : "preserve-pixel-size"}
        >
          <aside className={styles.aside} aria-label={panelLabel}>
            <div className={styles.top}>{panelTop}</div>
            <div className={styles.bottom}>{panelBottom}</div>
          </aside>
        </Panel>
      </Group>
    </div>
  );
}
