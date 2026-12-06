import type { NeighborhoodResponse } from "@yomawari/shared/map";
import { useTranslation } from "react-i18next";
import styles from "./star-map.module.scss";

interface StarMapProps {
  neighborhood: NeighborhoodResponse;
  /** Called with the id of a clicked system, to centre the map on it. */
  onPick: (systemId: number) => void;
}

/**
 * The neighbourhood as SVG. The server's logical box is the viewBox, so the points are drawn
 * as given and the browser scales them. Systems without a point (J-space) are left out.
 */
export function StarMap({ neighborhood, onPick }: StarMapProps) {
  const { t } = useTranslation();
  const { start, box, systems, connections } = neighborhood;
  const points = new Map(systems.flatMap((s) => (s.point === null ? [] : [[s.id, s.point]])));

  return (
    <svg
      className={styles.map}
      viewBox={`0 0 ${String(box.width)} ${String(box.height)}`}
      preserveAspectRatio="xMidYMid meet"
      aria-label={t("map.label")}
    >
      {connections.map(({ from, to, kind }) => {
        const a = points.get(from);
        const b = points.get(to);
        if (a === undefined || b === undefined) return null;
        return (
          <line
            key={`${String(from)}-${String(to)}-${kind}`}
            className={kind === "jumpBridge" ? styles["jump-bridge"] : styles.stargate}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
          />
        );
      })}
      {/* SVG paints in order, so the centre comes last to sit on top of its neighbours. */}
      {[...systems.filter((s) => s.id !== start), ...systems.filter((s) => s.id === start)].map(
        ({ id, name, securityBand, point }) => {
          if (point === null) return null;
          const centre = id === start;
          const pick = () => {
            onPick(id);
          };
          return (
            <g
              key={id}
              className={`${styles.system ?? ""} ${centre ? (styles.centre ?? "") : ""}`}
              role="button"
              tabIndex={0}
              aria-label={name}
              onClick={pick}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") pick();
              }}
            >
              {/* A ring with a gap around the centre's circle. */}
              {centre && <circle className={styles.ring} cx={point.x} cy={point.y} r={19} />}
              <circle
                className={styles[securityBand]}
                cx={point.x}
                cy={point.y}
                r={centre ? 11 : 8}
              />
              <text className={styles.label} x={point.x} y={point.y + (centre ? 38 : 24)}>
                {name}
              </text>
            </g>
          );
        },
      )}
    </svg>
  );
}
