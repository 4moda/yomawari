import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ReportPilot } from "../../domain/report.value";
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
      className={`${styles.link ?? ""} ${className ?? ""}`}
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

type Affiliation = Partial<
  Pick<ReportPilot, "ticker" | "allianceId" | "allianceName" | "corporationId" | "corporationName">
>;

/**
 * The short word for whom a pilot flies with: the ticker, else the alliance's or the
 * corporation's name, linking to the one it stands for. Nothing when none is known.
 */
export function AffiliationLink({
  who,
  className,
}: {
  who: Affiliation;
  className?: string | undefined;
}) {
  const { ticker, allianceId, allianceName, corporationId, corporationName } = who;
  const tag = ticker ?? allianceName ?? corporationName;
  if (!tag) return null;
  // A ticker is the alliance's when there is one.
  const alliance = !!allianceId && !!(ticker ?? allianceName);
  return (
    <ZkillLink
      kind={alliance ? "alliance" : "corporation"}
      id={alliance ? allianceId : corporationId}
      name={tag}
      className={className}
    >
      {tag}
    </ZkillLink>
  );
}
