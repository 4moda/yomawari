import { memo } from "react";
import { useTranslation } from "react-i18next";
import { shipClass } from "../../domain/ship-class.service";
import {
  freshness,
  type IntelSighting,
  newestEnemies,
  type Report,
  type ReportShip,
  type ReportShipCount,
  sameAges,
  type Sighting,
} from "../../domain/report.value";
import { Age } from "../atoms/age.component";
import { ShipClassShape } from "../atoms/ship-class-icon.component";
import styles from "./report-marker.module.scss";

/** The radius of the enemies' ring and of the icons' circle, in screen pixels. */
const RING = 16;
/** From this many pilots, one badge with their number circles instead of an icon each. */
const COUNT_FROM = 6;

const classOf = (ship: ReportShip | undefined) =>
  shipClass(ship?.shipGroupId ?? null, ship?.shipTypeId ?? null);

interface ReportMarkerProps {
  report: Report;
  /** The time ages are counted to. */
  now: number;
  /** How long a report stays, in minutes: how fast it turns old. */
  minutes: number;
  /** The system's point in the map's box. */
  x: number;
  y: number;
  detailed: boolean;
  orbiting: boolean;
}

/**
 * The marker of one system on the map, drawn in screen pixels around its dot. Enemies seen, by the
 * newer of killmails and intel: a red ring, their ship classes circling it (faster when
 * newer; orange with a dashed ring for intel) and a label. Enemies' losses: a grey cross with the lost ship's class, to the
 * left. Not detailed: a coloured dot only. Decorative: the map says the same in text beside it.
 */
function Marker({ report, now, minutes, x, y, detailed, orbiting }: ReportMarkerProps) {
  const { losses } = report;
  const enemies = newestEnemies(report);
  const dot = enemies === null ? "lost-dot" : "enemy-dot";
  return (
    <g
      className={styles.marker}
      transform={`translate(${String(x)} ${String(y)})`}
      data-system={report.systemId}
      aria-hidden="true"
    >
      <g className={styles.screen}>
        {!detailed ? (
          <circle className={`${styles[dot] ?? ""} ${intelClass(enemies?.intel)}`} r={4} />
        ) : (
          <>
            {enemies !== null && (
              <Enemies {...enemies} now={now} minutes={minutes} orbiting={orbiting} />
            )}
            {losses !== null && <Losses side={losses} now={now} minutes={minutes} />}
          </>
        )}
      </g>
    </g>
  );
}

/** Memoized: the map is drawn again with each answer, mostly with the same markers. */
export const ReportMarker = memo(Marker, (before, after) => {
  return (
    before.report === after.report &&
    before.minutes === after.minutes &&
    before.x === after.x &&
    before.y === after.y &&
    before.detailed === after.detailed &&
    before.orbiting === after.orbiting &&
    sameAges(after.report, before.now, after.now)
  );
});

interface SideProps {
  side: Sighting;
  now: number;
  minutes: number;
}

/** The class that sets apart what comes from intel. */
const intelClass = (intel: IntelSighting | null | undefined) => (intel ? (styles.intel ?? "") : "");

/**
 * One icon each, named or not (of no class where the ship is not known); a single badge with the
 * number from COUNT_FROM, and with "?" when the number is not known.
 */
function iconsOf({ count, ships }: Sighting): (ReportShipCount | "unknown" | "badge")[] {
  if (count === 0 || count >= COUNT_FROM) return ["badge"];
  const known = ships.flatMap((ship) => Array<ReportShipCount>(ship.count).fill(ship));
  return [...known, ...Array<"unknown">(Math.max(0, count - known.length)).fill("unknown")];
}

function Enemies({
  side,
  intel,
  now,
  minutes,
  orbiting,
}: SideProps & { intel: IntelSighting | null; orbiting: boolean }) {
  const { t } = useTranslation();
  const age = freshness(side.at, now, minutes);
  const icons = iconsOf(side);
  const label = (since: string) => {
    const said =
      side.count === 0
        ? t("report.intelLabel", { age: since })
        : t("report.enemies", { count: side.count, age: since });
    return intel?.notVisible ? t("report.notVisibleLabel", { label: said }) : said;
  };
  const moving = orbiting && age !== "stale" ? (styles.orbiting ?? "") : "";

  return (
    <g className={`${styles[age] ?? ""} ${moving} ${intelClass(intel)}`}>
      <circle className={styles.ring} r={RING} />
      <g className={styles.orbit}>
        {icons.map((ship, i) => {
          // Spread evenly, the first at the top.
          const angle = (i / icons.length) * 2 * Math.PI - Math.PI / 2;
          const at = `${(RING * Math.cos(angle)).toFixed(0)} ${(RING * Math.sin(angle)).toFixed(0)}`;
          return (
            <g key={i} transform={`translate(${at})`}>
              {/* Turns back as much as the orbit turns, so the icon stays upright. */}
              <g className={styles.upright}>
                {ship === "badge" ? (
                  <>
                    <circle className={styles.count} r={8} />
                    <text className={styles["count-text"]} dy="0.35em">
                      {side.count || "?"}
                    </text>
                  </>
                ) : (
                  <g className={styles.icon}>
                    <circle className={styles.backing} r={8} />
                    <ShipClassShape shipClass={classOf(ship === "unknown" ? undefined : ship)} />
                  </g>
                )}
              </g>
            </g>
          );
        })}
      </g>
      <Age
        as="text"
        at={side.at}
        format={label}
        className={styles.label}
        x={RING + 9}
        dy="0.35em"
      />
    </g>
  );
}

function Losses({ side, now, minutes }: SideProps) {
  return (
    <g
      className={styles[freshness(side.at, now, minutes)]}
      transform={`translate(${String(-RING - 12)} 0)`}
    >
      <path className={styles.cross} d="M-4-4 4 4M4-4-4 4" />
      <g className={styles["lost-ship"]} transform="translate(-15 0)">
        <circle className={styles.backing} r={8} />
        <ShipClassShape shipClass={classOf(side.pilots[0] ?? side.ships[0])} />
      </g>
    </g>
  );
}
