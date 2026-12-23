import type { ComponentPropsWithRef } from "react";
import styles from "./heading.module.scss";

type HeadingProps = Omit<ComponentPropsWithRef<"h2">, "className"> & {
  /** The level in the outline of the page; it does not change the look. */
  readonly as: "h1" | "h2" | "h3";
  /** `title`: a page or a dialog. `section`: a part of it. `group`: a few lines or fields. */
  readonly size: "title" | "section" | "group";
};

export function Heading({ as: Element, size, ...props }: HeadingProps) {
  return <Element {...props} className={styles[size]} />;
}
