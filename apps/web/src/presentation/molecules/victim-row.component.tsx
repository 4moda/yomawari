import { useTranslation } from "react-i18next";
import { characterPortraitUrl, shipImageUrl } from "../../domain/portrait-url.service";
import { ageMinutes, type KillRecord } from "../../domain/report.value";
import { shipClass } from "../../domain/ship-class.service";
import { KillLabel } from "../atoms/kill-label.component";
import { PodMarker } from "../atoms/pod-marker.component";
import { ReportImage } from "../atoms/report-image.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import styles from "./victim-row.module.scss";

interface VictimRowProps {
  kill: KillRecord;
  /** The time the age is counted to. */
  now: number;
}

/**
 * The headline of a kill: a large picture of the lost ship, its name (with the pod, if that went
 * too) over the pilot, and at the right end the kill's label over its age.
 */
export function VictimRow({ kill: { victim, pod, at }, now }: VictimRowProps) {
  const { t } = useTranslation();
  // A structure or a deployable has no pilot.
  const name =
    victim.name ?? t(victim.characterId === null ? "report.noPilot" : "report.unknownPilot");
  const shipName = victim.shipName ?? t("report.unknownShip");
  const groups = [victim.corporationName, victim.allianceName].filter((n) => !!n);
  const tag = victim.ticker ?? victim.allianceName ?? victim.corporationName ?? null;

  return (
    <li className={`${styles.victim ?? ""} ${styles[victim.standing] ?? ""}`}>
      <span className={styles.picture}>
        <ReportImage
          src={victim.shipTypeId === null ? null : shipImageUrl(victim.shipTypeId, 64)}
          label={victim.shipName ?? "?"}
          alt=""
        />
      </span>
      <span className={styles.ship}>
        <ShipClassIcon shipClass={shipClass(victim.shipGroupId, victim.shipTypeId)} />
        <span className={styles["ship-name"]} title={shipName}>
          {shipName}
        </span>
        {pod && <PodMarker pod={pod} />}
      </span>
      <span className={styles.label}>
        <KillLabel standing={victim.standing} />
      </span>
      <span className={styles.who} title={[name, ...groups].join(" · ")}>
        <span className={styles.portrait}>
          <ReportImage
            src={victim.characterId ? characterPortraitUrl(victim.characterId, 32) : null}
            label={victim.name ?? "?"}
            alt=""
          />
        </span>
        <a
          className={styles.name}
          href={victim.link ?? undefined}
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
        {tag !== null && <span className={styles.tag}>{tag}</span>}
      </span>
      <span className={styles.age}>{t("report.age", { count: ageMinutes(at, now) })}</span>
    </li>
  );
}
