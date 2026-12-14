import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { characterPortraitUrl, shipImageUrl } from "../../domain/portrait-url.service";
import type { ReportPilot, ReportShip } from "../../domain/report.value";
import { shipClass } from "../../domain/ship-class.service";
import { ReportImage } from "../atoms/report-image.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import styles from "./participant-row.module.scss";

interface ParticipantRowProps {
  /** Null when only the ship is known (intel). */
  pilot: ReportPilot | null;
  ship: ReportShip;
  /** How many of the ship, for a row without a pilot. */
  count?: number;
  /** Before the portrait: "by". */
  lead?: ReactNode;
  /** After the ticker: the kill's label. */
  label?: ReactNode;
  /** At the row's end: the age. */
  tail?: ReactNode;
  /** The pilot's name opens the kill on zKillboard. */
  link?: boolean;
  className?: string | undefined;
}

/**
 * One who was in a kill or a sighting, in the same columns for all of them: portrait, ship picture,
 * ship, then pilot and ticker. What is not known keeps its place.
 */
export function ParticipantRow({
  pilot,
  ship,
  count = 1,
  lead,
  label,
  tail,
  link = false,
  className,
}: ParticipantRowProps) {
  const { t } = useTranslation();
  // A structure or a deployable in a kill has no pilot.
  const nobody = link && pilot?.characterId === null;
  const name = pilot?.name ?? t(nobody ? "report.noPilot" : "report.unknownPilot");
  const shipName = ship.shipName ?? t("report.unknownShip");
  const groups = [pilot?.corporationName, pilot?.allianceName].filter((n) => !!n);
  const tag = pilot?.ticker ?? pilot?.allianceName ?? pilot?.corporationName ?? null;
  const unknown = styles.unknown ?? "";

  return (
    <li className={`${styles.row ?? ""} ${className ?? ""}`}>
      <span className={styles.lead}>{lead}</span>
      <span className={styles.portrait}>
        <ReportImage
          src={pilot?.characterId ? characterPortraitUrl(pilot.characterId, 32) : null}
          label={pilot?.name ?? "?"}
          alt=""
        />
      </span>
      <span className={styles.picture}>
        <ReportImage
          src={ship.shipTypeId === null ? null : shipImageUrl(ship.shipTypeId, 32)}
          label={ship.shipName ?? "?"}
          alt=""
        />
      </span>
      <span
        className={`${styles.ship ?? ""} ${ship.shipName === null ? unknown : ""}`}
        title={shipName}
      >
        <ShipClassIcon shipClass={shipClass(ship.shipGroupId, ship.shipTypeId)} />
        <span>{count > 1 ? t("report.shipCount", { ship: shipName, count }) : shipName}</span>
      </span>
      <span className={styles.who} title={[name, ...groups].join(" · ")}>
        {link ? (
          <a
            className={styles.name}
            href={pilot?.link ?? undefined}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("report.killLink", { pilot: name })}
            // A link of its own: not the click of the card around it, which goes to the map.
            onClick={(event) => {
              event.stopPropagation();
            }}
          >
            {name}
          </a>
        ) : (
          <span className={`${styles.name ?? ""} ${pilot?.name ? "" : unknown}`}>{name}</span>
        )}
        {tag !== null && <span className={styles.tag}>{tag}</span>}
        {label}
      </span>
      <span className={styles.tail}>{tail}</span>
    </li>
  );
}
