import type { NeighborhoodResponse } from "@yomawari/shared/map";
import { select } from "d3-selection";
import { type D3ZoomEvent, zoom, zoomIdentity } from "d3-zoom";
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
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
 * d3-zoom turns the wheel, drags and pinches into a scale and an offset. React draws the map once
 * per neighbourhood; the zoom writes the transform of the content `<g>` and `--map-zoom` straight
 * to the DOM, with no React render. The SCSS undoes the scale on lines, circles and labels, so they
 * keep their size on screen and zooming in spreads crowded systems apart.
 */
export function StarMap({ neighborhood, onPick }: StarMapProps) {
  const { t } = useTranslation();
  const { start, box, systems, connections } = neighborhood;
  const svgRef = useRef<SVGSVGElement>(null);
  const layerRef = useRef<SVGGElement>(null);
  // A pointer that moves more than 4 px is a drag, and d3-zoom swallows the click that follows.
  const [behaviour] = useState(() =>
    zoom<SVGSVGElement, unknown>().scaleExtent([1, MAX_ZOOM]).clickDistance(4),
  );

  // Binds the zoom to the map, and starts each new centre (or box) unzoomed. The zoom is kept when
  // only the jump count changes and this map stays mounted. A layout effect, so the new centre is
  // never painted under the old zoom.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (svg === null) return;
    const whole: [[number, number], [number, number]] = [
      [0, 0],
      [box.width, box.height],
    ];
    // Pans stay inside the viewBox, so the map cannot be dragged away. This bounds the viewBox,
    // not the visible area: the letterbox margins beside it may still show some of the map.
    behaviour
      .extent(whole)
      .translateExtent(whole)
      .on("zoom", ({ transform }: D3ZoomEvent<SVGSVGElement, unknown>) => {
        layerRef.current?.setAttribute("transform", transform.toString());
        svg.style.setProperty("--map-zoom", String(transform.k));
      });
    // No double-click zoom: a double click on a system re-centres the map instead.
    const selection = select(svg).call(behaviour).on("dblclick.zoom", null);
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

  const points = new Map(systems.flatMap((s) => (s.point === null ? [] : [[s.id, s.point]])));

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
        {/* The zoom sets this group's transform; React does not. */}
        <g ref={layerRef}>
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
                <g
                  key={id}
                  aria-label={name}
                  transform={`translate(${String(point.x)} ${String(point.y)})`}
                  {...control}
                >
                  {/* Drawn around (0, 0), so the SCSS can undo the zoom around the system. */}
                  <g className={styles.marker}>
                    {/* A ring with a gap around the centre's circle. */}
                    {centre && <circle className={styles.ring} r={19} />}
                    <circle className={styles[securityBand]} r={centre ? 11 : 8} />
                    <text className={styles.label} y={centre ? 38 : 24}>
                      {name}
                    </text>
                  </g>
                </g>
              );
            },
          )}
        </g>
      </svg>
    </div>
  );
}
