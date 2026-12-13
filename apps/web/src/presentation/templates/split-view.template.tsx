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
const PANEL_MIN_HEIGHT = 300;
/** The panel's lower part before the user changes it, and the smallest heights of both parts. */
const BOTTOM_SIZE = "60%";
const TOP_MIN_HEIGHT = 100;
const BOTTOM_MIN_HEIGHT = 160;
/** The dock below the main area before the user changes it, and the smallest heights, in px. */
const DOCK_HEIGHT = 240;
const DOCK_MIN_HEIGHT = 120;
/** The separator's strip (split-view.module.scss). */
const SEPARATOR_SIZE = 17;

/**
 * localStorage that does nothing when the browser refuses it (blocked storage, a full quota): the
 * sizes are then just not remembered.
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
  /** Below the main area, under a separator that changes its height; it scrolls its own content. */
  dock?: ReactNode;
  /** The panel's upper part; it scrolls its own content. */
  panelTop: ReactNode;
  /** The panel's lower part; it scrolls when its content is taller. */
  panelBottom: ReactNode;
  panelLabel: string;
  separatorLabel: string;
  /** The name of the separator between the main area and the dock. */
  dockSeparatorLabel: string;
  /** The name of the separator between the panel's two parts. */
  panelSeparatorLabel: string;
}

/**
 * Two panes with a separator to drag (or move with the arrow keys, Home and End): the main area
 * and an information panel on its right. In a narrow window the panel goes below. A second
 * separator divides the panel into an upper and a lower part, a third one the main area from the
 * dock below it, while there is one. The width and the parts' and the dock's heights are
 * remembered in the browser (ADR 0013). Layout only, no data.
 */
export function SplitViewTemplate({
  main,
  dock,
  panelTop,
  panelBottom,
  panelLabel,
  separatorLabel,
  dockSeparatorLabel,
  panelSeparatorLabel,
}: SplitViewTemplateProps) {
  const narrow = useNarrowWindow();
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "yomawari.split-view",
    storage: layoutStorage,
    // Not when the window changes size: that would forget the width the user chose.
    onlySaveAfterUserInteractions: true,
  });
  const docked = dock !== undefined;
  const mainLayout = useDefaultLayout({
    id: "yomawari.main-dock",
    // The dock comes and goes: its height is remembered apart from the layout without it.
    panelIds: docked ? ["map", "dock"] : ["map"],
    storage: layoutStorage,
    onlySaveAfterUserInteractions: true,
  });
  const parts = useDefaultLayout({
    id: "yomawari.side-panel",
    storage: layoutStorage,
    onlySaveAfterUserInteractions: true,
  });

  return (
    <div className={docked ? `${styles.split ?? ""} ${styles.docked ?? ""}` : styles.split}>
      <Group
        orientation={narrow ? "vertical" : "horizontal"}
        // Only the width is remembered: the stacked layout neither uses nor saves it.
        {...(narrow || defaultLayout === undefined ? {} : { defaultLayout })}
        {...(narrow ? {} : { onLayoutChanged })}
      >
        <Panel
          id="main"
          className={styles.main ?? ""}
          minSize={
            narrow
              ? MAIN_MIN_HEIGHT + (docked ? SEPARATOR_SIZE + DOCK_MIN_HEIGHT : 0)
              : MAIN_MIN_WIDTH
          }
        >
          {/* The map stays where it is in the tree when the dock comes and goes, so it keeps its
              zoom. */}
          <Group
            orientation="vertical"
            {...(mainLayout.defaultLayout === undefined
              ? {}
              : { defaultLayout: mainLayout.defaultLayout })}
            onLayoutChanged={mainLayout.onLayoutChanged}
          >
            <Panel id="map" className={styles.main ?? ""} minSize={MAIN_MIN_HEIGHT}>
              {main}
            </Panel>
            {docked && (
              <Separator className={styles.separator ?? ""} aria-label={dockSeparatorLabel} />
            )}
            {docked && (
              <Panel
                id="dock"
                className={styles.fill ?? ""}
                defaultSize={DOCK_HEIGHT}
                minSize={DOCK_MIN_HEIGHT}
                groupResizeBehavior="preserve-pixel-size"
              >
                {dock}
              </Panel>
            )}
          </Group>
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
            <Group
              orientation="vertical"
              {...(parts.defaultLayout === undefined ? {} : { defaultLayout: parts.defaultLayout })}
              onLayoutChanged={parts.onLayoutChanged}
            >
              <Panel id="top" className={styles.top ?? ""} minSize={TOP_MIN_HEIGHT}>
                {panelTop}
              </Panel>
              <Separator className={styles.separator ?? ""} aria-label={panelSeparatorLabel} />
              <Panel
                id="bottom"
                className={styles.bottom ?? ""}
                defaultSize={BOTTOM_SIZE}
                minSize={BOTTOM_MIN_HEIGHT}
              >
                {panelBottom}
              </Panel>
            </Group>
          </aside>
        </Panel>
      </Group>
    </div>
  );
}
