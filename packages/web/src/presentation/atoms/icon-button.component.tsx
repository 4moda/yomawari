import type { ComponentPropsWithRef } from "react";
import styles from "./icon-button.module.scss";

type IconButtonProps = Omit<ComponentPropsWithRef<"button">, "className" | "aria-label"> & {
  /** What it does, for screen readers: the icon (the children) says it only to the eye. */
  readonly label: string;
};

export function IconButton({ label, type = "button", ...props }: IconButtonProps) {
  return <button {...props} type={type} aria-label={label} className={styles.button} />;
}
