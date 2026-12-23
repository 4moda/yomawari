import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import styles from "./zkill-link.module.scss";

interface ZkillLinkProps {
  kind: "kill" | "character" | "corporation" | "alliance" | "ship";
  /** Null when not known: then it is not a link. */
  id: number | null | undefined;
  /** What the page is of, for the link's accessible name. */
  name?: string;
  /** The whole accessible name, where "<name> on zKillboard" does not say it. */
  label?: string;
  /** A second way to a page that another link beside it leads to: not for keys or readers. */
  mouseOnly?: boolean;
  /** Looks like a link at once, not only when pointed at. */
  prominent?: boolean;
  className?: string | undefined;
  title?: string;
  children: ReactNode;
}

/** A page of zKillboard, in a new tab. */
export function ZkillLink({
  kind,
  id,
  name = "",
  label,
  mouseOnly = false,
  prominent = false,
  className,
  title,
  children,
}: ZkillLinkProps) {
  const { t } = useTranslation();
  if (!id) {
    return (
      <span className={className} title={title}>
        {children}
      </span>
    );
  }
  return (
    <a
      className={`${styles.link ?? ""} ${prominent ? (styles.prominent ?? "") : ""} ${className ?? ""}`}
      href={`https://zkillboard.com/${kind}/${String(id)}/`}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      {...(mouseOnly
        ? { tabIndex: -1, "aria-hidden": true }
        : { "aria-label": label ?? t("report.zkillLink", { name }) })}
      // A link of its own: not the click of the card around it, which goes to the map.
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      {children}
    </a>
  );
}
