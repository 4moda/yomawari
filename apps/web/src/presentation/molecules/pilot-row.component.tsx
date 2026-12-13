import { useTranslation } from "react-i18next";
import {
  allianceLogoUrl,
  characterPortraitUrl,
  corporationLogoUrl,
} from "../../domain/portrait-url.service";
import type { ReportPilot } from "../../domain/report.value";
import { shipClass } from "../../domain/ship-class.service";
import { ReportImage } from "../atoms/report-image.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import styles from "./pilot-row.module.scss";

interface PilotRowProps {
  pilot: ReportPilot;
  /** Also the corporation and alliance as text, and the link to the kill (the panel). */
  detailed?: boolean;
  /** Leaves the ship out when nothing is known of it, rather than saying so (intel). */
  optionalShip?: boolean;
}

/**
 * One pilot of a report: portrait, one logo (the alliance's, or the corporation's without one),
 * name and ship.
 */
export function PilotRow({ pilot, detailed = false, optionalShip = false }: PilotRowProps) {
  const { t } = useTranslation();
  const name = pilot.name ?? t("report.unknownPilot");
  const ship = pilot.shipName ?? t("report.unknownShip");
  const group = [pilot.corporationName, pilot.allianceName].filter((n) => n !== null).join(" · ");
  const logo =
    pilot.allianceId !== null
      ? allianceLogoUrl(pilot.allianceId, 32)
      : pilot.corporationId !== null
        ? corporationLogoUrl(pilot.corporationId, 32)
        : null;

  return (
    <li className={styles.row}>
      <ReportImage
        src={pilot.characterId === null ? null : characterPortraitUrl(pilot.characterId, 32)}
        label={name}
        alt=""
      />
      {logo === null ? (
        <span className={styles.empty} />
      ) : (
        <ReportImage
          src={logo}
          label={pilot.allianceName ?? pilot.corporationName ?? "?"}
          alt={detailed ? "" : group}
          title={group}
        />
      )}
      <span className={styles.text}>
        <span className={styles.name}>{name}</span>
        {detailed && group !== "" && <span className={styles.group}>{group}</span>}
        {!(optionalShip && pilot.shipName === null && pilot.shipTypeId === null) && (
          <span className={styles.ship}>
            <ShipClassIcon shipClass={shipClass(pilot.shipGroupId, pilot.shipTypeId)} />
            {ship}
          </span>
        )}
      </span>
      {detailed && pilot.link !== null && (
        <a
          className={styles.link}
          href={pilot.link}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("report.killLink", { pilot: name })}
        >
          {t("report.kill")}
        </a>
      )}
    </li>
  );
}
