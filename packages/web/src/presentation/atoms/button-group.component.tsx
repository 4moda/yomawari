import type { ReactNode } from "react";
import styles from "./button-group.module.scss";

/** One opaque frame around icon buttons that belong together, one above the other, over the map. */
export function ButtonGroup({
  label,
  children,
}: {
  /** Leave it out for a single button. */
  readonly label?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className={styles.group} role={label && "group"} aria-label={label}>
      {children}
    </div>
  );
}
