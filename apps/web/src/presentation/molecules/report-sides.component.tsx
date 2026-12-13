import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import {
  FLEET_FROM,
  reportRows,
  type ReportRow,
  shareRows,
  shipKey,
  unlisted,
} from "../../domain/report-rows.service";
import { ageMinutes, type Report, type Sighting } from "../../domain/report.value";
import { PilotRow } from "./pilot-row.component";
import { ShipRow } from "./ship-row.component";
import styles from "./report-sides.module.scss";

/** How many lines of a short list are shown, all sides together. */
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

/** One list: the killers, what intel said, or the losses. */
interface Side {
  readonly kind: "enemies" | "intel" | "losses";
  readonly sighting: Sighting;
  readonly rows: readonly ReportRow[];
}

/**
 * Who a report has: enemies seen (killmails and intel apart, the newer first), then enemies'
 * losses, each with its age. The items are siblings, laid out by the parent.
 */
export function ReportSides({ report, now, detailed = false, flow = false }: ReportSidesProps) {
  const { t } = useTranslation();
  const sideOf = (kind: Side["kind"], sighting: Sighting | null | undefined): Side[] => {
    if (!sighting) return [];
    // Intel may name a fleet without its ships: then there is nothing to sum it up by.
    const byShip = !detailed && sighting.count >= FLEET_FROM && sighting.ships.length > 0;
    return [{ kind, sighting, rows: reportRows(sighting, byShip) }];
  };
  const seen = [...sideOf("enemies", report.enemies), ...sideOf("intel", report.intel)].sort(
    (a, b) => b.sighting.at - a.sighting.at,
  );
  const lost = sideOf("losses", report.losses);
  const total = (sides: Side[]) => sides.reduce((sum, { rows }) => sum + rows.length, 0);
  const [seenLimit, lossLimit] = detailed
    ? [total(seen), total(lost)]
    : shareRows(total(seen), total(lost), SHORT_ROWS);
  // The newer of the two sightings takes what it needs of their lines, the older the rest.
  const newerLimit = Math.min(seenLimit, seen[0]?.rows.length ?? 0);
  const limits = [newerLimit, seenLimit - newerLimit];

  const heading = ({ kind, sighting }: Side) => {
    const age = t("report.age", { count: ageMinutes(sighting.at, now) });
    const { count } = sighting;
    if (kind === "losses") return t("report.lossesHeading", { count, age });
    if (kind === "enemies") return t("report.enemiesHeading", { count, age });
    return count === 0
      ? t("report.intelUnknownHeading", { age })
      : t("report.intelHeading", { count, age });
  };
  const list = (side: Side, limit: number) => {
    const rows = side.rows.slice(0, limit);
    const more = unlisted(side.sighting, rows, side.kind === "intel");
    return (
      <Fragment key={side.kind}>
        <p className={styles[side.kind === "losses" ? "losses" : "enemies"]}>{heading(side)}</p>
        {side.kind === "intel" && report.intel?.notVisible && (
          <p className={styles.note}>{t("report.notVisible")}</p>
        )}
        <ul className={flow ? styles.flow : styles.list}>
          {rows.map((row, i) =>
            row.kind === "pilot" ? (
              <PilotRow
                key={row.pilot.characterId ?? i}
                pilot={row.pilot}
                detailed={detailed}
                optionalShip={side.kind === "intel"}
              />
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
      </Fragment>
    );
  };

  return (
    <>
      {seen.map((side, i) => list(side, limits[i] ?? 0))}
      {lost.map((side) => list(side, lossLimit))}
    </>
  );
}
