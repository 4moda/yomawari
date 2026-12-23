import type { ReactNode } from "react";
import styles from "./warning-note.module.scss";

/** A short line about something that does not work, which can hold a link or a button to fix it. */
export function WarningNote({ children }: { readonly children: ReactNode }) {
  return (
    <p className={styles.note} role="status">
      {children}
    </p>
  );
}
