import type { ComponentPropsWithRef } from "react";
import styles from "./text-button.module.scss";

/** A button that reads as the text it is in: its look comes from the `Heading` or `Text` around or in it. */
export function TextButton(props: Omit<ComponentPropsWithRef<"button">, "className">) {
  return <button type="button" {...props} className={styles.button} />;
}
