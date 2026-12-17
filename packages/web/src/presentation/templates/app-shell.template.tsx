import type { ReactNode } from "react";
import styles from "./app-shell.module.scss";

interface AppShellTemplateProps {
  header: ReactNode;
  /** The main area runs edge to edge, under the header to the window's bottom, with no padding. */
  flush?: boolean;
  children: ReactNode;
}

/** Page frame: a header bar on top and the main area below it. Layout only, no data. */
export function AppShellTemplate({ header, flush = false, children }: AppShellTemplateProps) {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>{header}</header>
      <main className={flush ? `${styles.main ?? ""} ${styles.flush ?? ""}` : (styles.main ?? "")}>
        {children}
      </main>
    </div>
  );
}
