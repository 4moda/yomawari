import type { ComponentPropsWithRef } from "react";
import styles from "./icon-button.module.scss";

interface Label {
  /** What it does, for screen readers: the icon (the children) says it only to the eye. */
  readonly label: string;
}

type IconButtonProps = Omit<ComponentPropsWithRef<"button">, "className" | "aria-label"> &
  Label & {
    /** `warning`: mends something that does not work. */
    readonly tone?: "normal" | "warning";
  };
type IconLinkProps = Omit<ComponentPropsWithRef<"a">, "className" | "aria-label"> & Label;

/** `aria-pressed` fills it while it is on. */
export function IconButton({ label, tone = "normal", type = "button", ...props }: IconButtonProps) {
  return (
    <button {...props} type={type} aria-label={label} data-tone={tone} className={styles.button} />
  );
}

/** A link that looks like an icon button. */
export function IconLink({ label, ...props }: IconLinkProps) {
  return <a {...props} aria-label={label} className={styles.button} />;
}
