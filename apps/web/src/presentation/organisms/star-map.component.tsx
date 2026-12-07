import type { NeighborhoodResponse } from "@yomawari/shared/map";
import { select } from "d3-selection";
import { type D3ZoomEvent, zoom, zoomIdentity } from "d3-zoom";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ZoomControls } from "../atoms/zoom-controls.component";
import styles from "./star-map.module.scss";

/** The zoom runs from the whole map (1x) to 8x. */
const MAX_ZOOM = 8;
/** One press of a zoom button. */
const ZOOM_STEP = 1.5;

interface StarMapProps {
  neighborhood: NeighborhoodResponse;
  /** Called with the id of a clicked system, to centre the map on it. */
  onPick: (systemId: number) => void;
}

/**
 * The neighbourhood as SVG. The server's logical box is the viewBox, so the browser scales it to
 * the screen. Systems without a point (J-space) are left out.
 *
 * d3-zoom turns the wheel, drags and pinches into a scale and an offset. Only the positions are
 * zoomed: circles, lines and labels keep their size, so zooming in spreads crowded systems apart.
 */
export function StarMap({ neighborhood, onPick }: StarMapProps) {
  const { t } = useTranslation();
  const { start, box, systems, connections } = neighborhood;
  const svgRef = useRef<SVGSVGElement>(null);
  // A pointer that moves more than 4 px is a drag, and d3-zoom swallows the click that follows.
  const [behaviour] = useState(() =>
    zoom<SVGSVGElement, unknown>().scaleExtent([1, MAX_ZOOM]).clickDistance(4),
  );
  const [transform, setTransform] = useState(zoomIdentity);

  // Binds the zoom to the map, and starts each centre unzoomed.
  useEffect(() => {
    const svg = svgRef.current;
    if (svg === null) return;
    const whole: [[number, number], [number, number]] = [
      [0, 0],
      [box.width, box.height],
    ];
    // translateExtent keeps the box filling the view, so the map cannot be dragged away.
    behaviour
      .extent(whole)
      .translateExtent(whole)
      .on("zoom", (event: D3ZoomEvent<SVGSVGElement, unknown>) => {
        setTransform(event.transform);
      });
    const selection = select(svg).call(behaviour);
    behaviour.transform(selection, zoomIdentity);
    return () => {
      selection.on(".zoom", null);
    };
  }, [behaviour, box.width, box.height, start]);

  const zoomBy = (factor: number) => {
    if (svgRef.current !== null) behaviour.scaleBy(select(svgRef.current), factor);
  };
  const reset = () => {
    if (svgRef.current !== null) behaviour.transform(select(svgRef.current), zoomIdentity);
  };

  const points = new Map(
    systems.flatMap((s) =>
      s.point === null
        ? []
        : [[s.id, { x: transform.applyX(s.point.x), y: transform.applyY(s.point.y) }]],
    ),
  );

  return (
    <div className={styles.frame}>
      {/* First in the DOM, so Tab reaches the buttons before the many systems. */}
      <ZoomControls
        onZoomIn={() => {
          zoomBy(ZOOM_STEP);
        }}
        onZoomOut={() => {
          zoomBy(1 / ZOOM_STEP);
        }}
        onReset={reset}
      />
      <svg
        ref={svgRef}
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
          ({ id, name, securityBand }) => {
            const point = points.get(id);
            if (point === undefined) return null;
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
    </div>
  );
}
