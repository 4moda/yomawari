import type { ReportPilot } from "../../domain/report.value";
import styles from "./pilot-name.module.scss";
import { ZkillLink } from "./zkill-link.component";

type Affiliation = Partial<
  Pick<ReportPilot, "ticker" | "allianceId" | "allianceName" | "corporationId" | "corporationName">
>;

interface PilotNameProps {
  /** Null when not known: then the ticker stands where the name would be, unless it can link. */
  name: string | null;
  characterId?: number | null | undefined;
  /** Whom they fly with; null when nothing of it is known. */
  who: Affiliation | null;
  /** Said where there is neither a name nor a ticker. */
  fallback?: string;
  /** False where a link cannot be, as inside a button. */
  linked?: boolean;
  /** The name's link is a second way to a page another link leads to: not for keys or readers. */
  nameMouseOnly?: boolean;
  title?: string | undefined;
  className?: string | undefined;
  nameClassName?: string | undefined;
}

/**
 * A pilot as every screen says it: "Name [TICKER]", the alliance's ticker, else the corporation's
 * (their full name while no ticker is known). The name links to the pilot, the ticker to the one
 * it stands for, and says their full names on hover. Where there is little room the name is cut first.
 */
export function PilotName({
  name,
  characterId,
  who,
  fallback,
  linked = true,
  nameMouseOnly = false,
  title,
  className,
  nameClassName,
}: PilotNameProps) {
  const { ticker, allianceId, allianceName, corporationId, corporationName } = who ?? {};
  const tag = ticker ?? allianceName ?? corporationName;
  // A ticker is the alliance's when there is one.
  const alliance = !!allianceId && !!(ticker ?? allianceName);
  // A pilot known only by id keeps a name to click, the way to their page.
  const shownName = name ?? (tag && !(linked && characterId) ? undefined : fallback);
  // Who the ticker stands for, told on hover and to readers.
  const full = [allianceName, corporationName].filter((n) => !!n).join(" · ");

  const tagClass = `${styles.tag ?? ""} ${ticker ? "" : (styles.long ?? "")}`;

  return (
    <span className={`${styles.pilot ?? ""} ${className ?? ""}`} title={title}>
      {shownName !== undefined && (
        <ZkillLink
          kind="character"
          id={linked ? characterId : null}
          name={shownName}
          className={`${styles.name ?? ""} ${nameClassName ?? ""}`}
          mouseOnly={nameMouseOnly}
        >
          {shownName}
        </ZkillLink>
      )}
      {/* For what reads or copies the text; the gap on screen is the flex box's. */}
      {shownName !== undefined && tag ? " " : null}
      {tag &&
        (linked ? (
          <ZkillLink
            kind={alliance ? "alliance" : "corporation"}
            id={alliance ? allianceId : corporationId}
            name={full || tag}
            {...(full && { title: full })}
            className={tagClass}
          >
            [{tag}]
          </ZkillLink>
        ) : full ? (
          // An image's name is what a button around it reads out in place of the letters.
          <span role="img" aria-label={full} title={full} className={tagClass}>
            [{tag}]
          </span>
        ) : (
          <span className={tagClass}>[{tag}]</span>
        ))}
    </span>
  );
}
