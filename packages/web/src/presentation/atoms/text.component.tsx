import type { HTMLAttributes } from "react";
import styles from "./text.module.scss";

type TextProps = Omit<HTMLAttributes<HTMLElement>, "className"> & {
  readonly as?: "p" | "span" | "label" | "div";
  /** Of a label: the id of its field. */
  readonly htmlFor?: string;
  /** `large`: the name a card is about. `medium`: lists and help. `small`: extra facts. */
  readonly size?: "large" | "body" | "medium" | "small";
  /** `accent`: something to press. `intel`: told by intel chat. `friend`: about a friend. */
  readonly tone?: "normal" | "muted" | "ok" | "warning" | "danger" | "accent" | "intel" | "friend";
  readonly strong?: boolean;
  /** Never wraps: what does not fit is cut with an ellipsis. */
  readonly oneLine?: boolean;
};

/**
 * Any text that is not a heading; a `div` sets the look of all the text in it. Its place on the page is
 * up to the element around it.
 */
export function Text({
  as: Element = "p",
  size = "body",
  tone = "normal",
  strong = false,
  oneLine = false,
  ...props
}: TextProps) {
  const classes = [
    styles.text,
    styles[size],
    styles[tone],
    strong ? styles.strong : undefined,
    oneLine ? styles["one-line"] : undefined,
  ];
  return <Element {...props} className={classes.filter(Boolean).join(" ")} />;
}
