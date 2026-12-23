import type { ComponentPropsWithRef } from "react";
import styles from "./menu-item.module.scss";

/**
 * The look of one entry of a context menu, inside Radix's item (`asChild`), which gives it the
 * behavior and says by `data-` attributes whether it is pointed at, open or disabled (ADR 0019).
 */
export function MenuItem(props: Omit<ComponentPropsWithRef<"div">, "className">) {
  return <div {...props} className={styles.item} />;
}

export function MenuItemLink(props: Omit<ComponentPropsWithRef<"a">, "className">) {
  return <a {...props} className={styles.item} />;
}
