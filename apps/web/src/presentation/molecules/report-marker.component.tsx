import { useTranslation } from "react-i18next";
import { isInterdictor, shipClass } from "../../domain/ship-class.service";
import { ageMinutes, freshness, type Report, type Sighting } from "../../domain/report.value";
import { ShipClassShape } from "../atoms/ship-class-icon.component";
import styles from "./report-marker.module.scss";

/** The radius of the enemies' ring and of the icons' circle, in screen pixels. */
const RING = 13;
/** From this many pilots, one badge with their number circles instead of an icon each. */
const COUNT_FROM = 6;

interface ReportMarkerProps {
  report: Report;
  /** The time ages are counted to. */
  now: number;
  /** The system's point in the map's box. */
  x: number;
  y: number;
  detailed: boolean;
  orbiting: boolean;
}

/**
 * The marker of one system on the map, drawn in screen pixels around its dot. Enemies seen: a red
 * ring, their ship classes circling it (faster when newer) and a label. Enemies' losses: a grey
 * cross with the lost ship's class, to the left. Not detailed: a coloured dot only. Decorative: the
 * map says the same in text beside it.
 */
export function ReportMarker({ report, now, x, y, detailed, orbiting }: ReportMarkerProps) {
  const { enemies, losses } = report;
  return (
    <g
      className={styles.marker}
      transform={`translate(${String(x)} ${String(y)})`}
      data-system={report.systemId}
      aria-hidden="true"
    >
      <g className={styles.screen}>
        {!detailed ? (
          <circle className={styles[enemies === null ? "lost-dot" : "enemy-dot"]} r={4} />
        ) : (
          <>
            {enemies !== null && <Enemies side={enemies} now={now} orbiting={orbiting} />}
            {losses !== null && <Losses side={losses} now={now} />}
          </>
        )}
      </g>
    </g>
  );
}

function Enemies({ side, now, orbiting }: { side: Sighting; now: number; orbiting: boolean }) {
  const { t } = useTranslation();
  const age = freshness(side.at, now);
  const icons = side.count >= COUNT_FROM ? [null] : side.pilots.slice(0, side.count);
  const interdiction = side.ships.some(({ shipGroupId }) => isInterdictor(shipGroupId));
  const moving = orbiting && age !== "stale" ? (styles.orbiting ?? "") : "";

  return (
    <g className={`${styles[age] ?? ""} ${moving}`}>
      <circle className={styles.ring} r={RING} />
      <g className={styles.orbit}>
        {icons.map((pilot, i) => {
          // Spread evenly, the first at the top.
          const angle = (i / icons.length) * 2 * Math.PI - Math.PI / 2;
          const at = `${(RING * Math.cos(angle)).toFixed(1)} ${(RING * Math.sin(angle)).toFixed(1)}`;
          return (
            <g key={pilot?.characterId ?? "count"} transform={`translate(${at})`}>
              {/* Turns back as much as the orbit turns, so the icon stays upright. */}
              <g className={styles.upright}>
                {pilot === null ? (
                  <>
                    <circle className={styles.count} r={8} />
                    <text className={styles["count-text"]} dy="0.35em">
                      {side.count}
                    </text>
                  </>
                ) : (
                  <g className={styles.icon}>
                    <ShipClassShape shipClass={shipClass(pilot.shipGroupId)} />
                  </g>
                )}
              </g>
            </g>
          );
        })}
      </g>
      <text className={styles.label} x={RING + 9} dy="0.35em">
        {t("report.enemies", {
          count: side.count,
          age: t("report.age", { count: ageMinutes(side.at, now) }),
        })}
      </text>
      {interdiction && (
        <text className={`${styles.label ?? ""} ${styles.warning ?? ""}`} x={RING + 9} y={17}>
          {t("report.interdiction")}
        </text>
      )}
    </g>
  );
}

function Losses({ side, now }: { side: Sighting; now: number }) {
  return (
    <g className={styles[freshness(side.at, now)]} transform={`translate(${String(-RING - 12)} 0)`}>
      <path className={styles.cross} d="M-4-4 4 4M4-4-4 4" />
      <g className={styles["lost-ship"]} transform="translate(-13 0)">
        <ShipClassShape shipClass={shipClass(side.pilots[0]?.shipGroupId ?? null)} />
      </g>
    </g>
  );
}
