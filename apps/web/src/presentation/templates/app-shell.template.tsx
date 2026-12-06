import type { ReactNode } from "react";
import styles from "./app-shell.module.scss";

interface AppShellTemplateProps {
  header: ReactNode;
  children: ReactNode;
}

/** Page frame: a header bar on top and the main area below. Layout only, no data. */
export function AppShellTemplate({ header, children }: AppShellTemplateProps) {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>{header}</header>
      <main className={styles.main}>{children}</main>
    </div>
  );
}
