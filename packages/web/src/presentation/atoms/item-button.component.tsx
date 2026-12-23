import type { ComponentPropsWithRef } from "react";
import styles from "./item-button.module.scss";

/** One entry of a list to choose from. `aria-current` marks the chosen one. */
export function ItemButton(props: Omit<ComponentPropsWithRef<"button">, "className">) {
  return <button type="button" {...props} className={styles.item} />;
}
