import type { NeighborhoodResponse } from "@yomawari/shared/map";
import type { KeyboardEvent } from "react";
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
      role="group"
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
          // The centre is already the centre: it is a picture, not a button.
          const control = centre
            ? { role: "img", className: styles.centre }
            : {
                role: "button",
                className: styles.system,
                tabIndex: 0,
                onClick: () => {
                  onPick(id);
                },
                onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault(); // Space would scroll the page
                  if (!event.repeat) onPick(id);
                },
              };
          return (
            <g key={id} aria-label={name} {...control}>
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
