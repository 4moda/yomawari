import { useTranslation } from "react-i18next";
import { FLEET_FROM, reportRows, shareRows, shipKey } from "../../domain/report-rows.service";
import { ageMinutes, type Report, type Sighting } from "../../domain/report.value";
import { PilotRow } from "./pilot-row.component";
import { ShipRow } from "./ship-row.component";
import styles from "./report-details.module.scss";

/** How many lines the hover card shows, both sides together. */
const CARD_ROWS = 8;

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
  const linesOf = (sighting: Sighting | null) =>
    sighting === null ? [] : reportRows(sighting, !detailed && sighting.count >= FLEET_FROM);
  const enemies = linesOf(report.enemies);
  const losses = linesOf(report.losses);
  const [enemyRows, lossRows] = detailed
    ? [enemies.length, losses.length]
    : shareRows(enemies.length, losses.length, CARD_ROWS);

  const side = (
    heading: "enemiesHeading" | "lossesHeading",
    sighting: Sighting,
    rows: ReturnType<typeof reportRows>,
  ) => {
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
      {report.enemies !== null &&
        side("enemiesHeading", report.enemies, enemies.slice(0, enemyRows))}
      {report.losses !== null && side("lossesHeading", report.losses, losses.slice(0, lossRows))}
      <p className={styles.note}>{t("report.source", { source: "zKillboard" })}</p>
    </div>
  );
}
