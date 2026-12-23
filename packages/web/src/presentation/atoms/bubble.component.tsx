import type { ReactNode } from "react";
import styles from "./bubble.module.scss";

interface BubbleProps {
  /** `warning`: about something that does not work. */
  readonly tone: "normal" | "warning";
  /** Where the tail is: near the left (`start`) or the right (`end`) edge. */
  readonly tail?: "start" | "end";
  readonly children: ReactNode;
}

/** A speech bubble that points up at what it is about. Its place is up to the element around it. */
export function Bubble({ tone, tail = "start", children }: BubbleProps) {
  return (
    <div className={styles.bubble} data-tone={tone} data-tail={tail} role="status">
      {children}
    </div>
  );
}
