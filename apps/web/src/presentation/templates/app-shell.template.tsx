import type { ReactNode } from "react";
import styles from "./app-shell.module.scss";

interface AppShellTemplateProps {
  header: ReactNode;
  footer: ReactNode;
  children: ReactNode;
}

/** Page frame: a header bar on top, the main area, and a footer. Layout only, no data. */
export function AppShellTemplate({ header, footer, children }: AppShellTemplateProps) {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>{header}</header>
      <main className={styles.main}>{children}</main>
      <footer className={styles.footer}>{footer}</footer>
    </div>
  );
}
