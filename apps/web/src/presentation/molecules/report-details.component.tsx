import { useTranslation } from "react-i18next";
import { FLEET_FROM, reportRows, shipKey } from "../../domain/report-rows.service";
import { ageMinutes, type Report, type Sighting } from "../../domain/report.value";
import { PilotRow } from "./pilot-row.component";
import { ShipRow } from "./ship-row.component";
import styles from "./report-details.module.scss";

/** How many lines of each side the hover card shows. */
const CARD_ROWS = 5;

interface ReportDetailsProps {
  /** Undefined when nothing was reported in the system. */
  report: Report | undefined;
  /** Whether having no report means that nothing was reported (`Reports.complete`). */
  complete: boolean;
  /** The time ages are counted to. */
  now: number;
  /**
   * Every known pilot with names and links (the panel), or a few lines (the hover card), which
   * sums a fleet up by ship.
   */
  detailed?: boolean;
}

/**
 * The facts of one system's report: enemies seen, then enemies' losses, and where it comes from.
 * Without a report it says so (or that the reports are not all in yet), and that this does not mean
 * safe.
 */
export function ReportDetails({ report, complete, now, detailed = false }: ReportDetailsProps) {
  const { t } = useTranslation();

  if (report === undefined) {
    return (
      <div className={styles.details}>
        <p className={styles.line}>{t(complete ? "report.none" : "report.incomplete")}</p>
        <p className={styles.note}>{t("report.notSafe")}</p>
      </div>
    );
  }
  const side = (heading: "enemiesHeading" | "lossesHeading", sighting: Sighting) => {
    const all = reportRows(sighting, !detailed && sighting.count >= FLEET_FROM);
    const rows = detailed ? all : all.slice(0, CARD_ROWS);
    const more = sighting.count - rows.reduce((sum, row) => sum + row.count, 0);
    return (
      <>
        <p className={styles[heading === "enemiesHeading" ? "enemies" : "losses"]}>
          {t(`report.${heading}`, {
            count: sighting.count,
            age: t("report.age", { count: ageMinutes(sighting.at, now) }),
          })}
        </p>
        <ul className={styles.list}>
          {rows.map((row, i) =>
            row.kind === "pilot" ? (
              <PilotRow key={row.pilot.characterId ?? i} pilot={row.pilot} detailed={detailed} />
            ) : (
              <ShipRow
                key={`ship:${String(shipKey(row.ship))}`}
                ship={row.ship}
                count={row.count}
              />
            ),
          )}
        </ul>
        {more > 0 && <p className={styles.note}>{t("report.more", { count: more })}</p>}
      </>
    );
  };

  return (
    <div className={styles.details}>
      {report.enemies !== null && side("enemiesHeading", report.enemies)}
      {report.losses !== null && side("lossesHeading", report.losses)}
      <p className={styles.note}>{t("report.source", { source: "zKillboard" })}</p>
    </div>
  );
}
