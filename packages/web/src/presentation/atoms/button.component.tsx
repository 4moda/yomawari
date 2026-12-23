import type { ComponentPropsWithRef } from "react";
import styles from "./button.module.scss";

interface Look {
  /**
   * `primary`: the main action, one per view. `danger`: deletes something. `warning`: mends something
   * that does not work. `quiet`: text in a list that opens something; the edge shows when pointed at
   * or open.
   */
  readonly variant?: "normal" | "primary" | "danger" | "warning" | "quiet";
}

type ButtonProps = Omit<ComponentPropsWithRef<"button">, "className"> & Look;
type LinkButtonProps = Omit<ComponentPropsWithRef<"a">, "className"> & Look;

/** While busy, prefer `aria-disabled` to `disabled`, which drops the keyboard focus to the page. */
export function Button({ variant = "normal", type = "button", ...props }: ButtonProps) {
  return <button {...props} type={type} className={styles[variant]} />;
}

/** A link that looks like a button. */
export function LinkButton({ variant = "normal", ...props }: LinkButtonProps) {
  return <a {...props} className={styles[variant]} />;
}
