import { useTranslation } from "react-i18next";
import { FLEET_FROM, reportRows, shareRows, shipKey } from "../../domain/report-rows.service";
import { ageMinutes, type Report, type Sighting } from "../../domain/report.value";
import { PilotRow } from "./pilot-row.component";
import { ShipRow } from "./ship-row.component";
import styles from "./report-sides.module.scss";

/** How many lines of a short list are shown, both sides together. */
const SHORT_ROWS = 8;

interface ReportSidesProps {
  report: Report;
  /** The time ages are counted to. */
  now: number;
  /**
   * Every known pilot with names and links (the panel), or a few lines (the hover card and the
   * feed), which sum a fleet up by ship.
   */
  detailed?: boolean;
  /** Lays a side's pilots and ships next to each other, wrapping, rather than one a line (the feed). */
  flow?: boolean;
}

/**
 * Who a report has: enemies seen, then enemies' losses, each with its age. The items are siblings,
 * laid out by the parent.
 */
export function ReportSides({ report, now, detailed = false, flow = false }: ReportSidesProps) {
  const { t } = useTranslation();
  const linesOf = (sighting: Sighting | null) =>
    sighting === null ? [] : reportRows(sighting, !detailed && sighting.count >= FLEET_FROM);
  const enemies = linesOf(report.enemies);
  const losses = linesOf(report.losses);
  const [enemyRows, lossRows] = detailed
    ? [enemies.length, losses.length]
    : shareRows(enemies.length, losses.length, SHORT_ROWS);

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
        <ul className={flow ? styles.flow : styles.list}>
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
    <>
      {report.enemies !== null &&
        side("enemiesHeading", report.enemies, enemies.slice(0, enemyRows))}
      {report.losses !== null && side("lossesHeading", report.losses, losses.slice(0, lossRows))}
    </>
  );
}
