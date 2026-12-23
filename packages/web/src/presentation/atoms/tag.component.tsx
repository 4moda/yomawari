import type { ReactNode } from "react";
import styles from "./tag.module.scss";

/** A short extra fact from intel chat, such as a gate or a bubble. */
export function Tag({ children }: { readonly children: ReactNode }) {
  return <span className={styles.tag}>{children}</span>;
}
