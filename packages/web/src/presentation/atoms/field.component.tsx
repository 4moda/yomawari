import type { ComponentPropsWithRef } from "react";
import styles from "./field.module.scss";

// Both fill the width of the element around them.

/** A field to type into. `aria-invalid` marks a wrong value. */
export function Input(props: Omit<ComponentPropsWithRef<"input">, "className">) {
  return <input type="text" {...props} className={styles.field} />;
}

export function Select(props: Omit<ComponentPropsWithRef<"select">, "className">) {
  return <select {...props} className={styles.field} />;
}
