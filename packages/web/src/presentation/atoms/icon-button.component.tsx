import type { ComponentPropsWithRef } from "react";
import styles from "./icon-button.module.scss";

interface Label {
  /** What it does, for screen readers: the icon (the children) says it only to the eye. */
  readonly label: string;
}

type IconButtonProps = Omit<ComponentPropsWithRef<"button">, "className" | "aria-label"> & Label;
type IconLinkProps = Omit<ComponentPropsWithRef<"a">, "className" | "aria-label"> & Label;

/** `aria-pressed` fills it while it is on. */
export function IconButton({ label, type = "button", ...props }: IconButtonProps) {
  return <button {...props} type={type} aria-label={label} className={styles.button} />;
}

/** A link that looks like an icon button. */
export function IconLink({ label, ...props }: IconLinkProps) {
  return <a {...props} aria-label={label} className={styles.button} />;
}
