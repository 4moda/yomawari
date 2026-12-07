import type { NeighborhoodResponse } from "@yomawari/shared/map";
import { select } from "d3-selection";
import { type D3ZoomEvent, zoom, zoomIdentity, zoomTransform } from "d3-zoom";
import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ArrowDirection, stepInDirection } from "../../domain/arrow-step.service";
import { type LabelCandidate, placeLabels } from "../../domain/label-placement.service";
import { ZoomControls } from "../atoms/zoom-controls.component";
import styles from "./star-map.module.scss";

/** The zoom runs from the whole map (1x) to 8x. */
const MAX_ZOOM = 8;
/** One press of a zoom button. */
const ZOOM_STEP = 1.5;
/**
 * Markers in viewBox units: the outer radius (the centre's ring), the label's font size (as in the
 * SCSS) and its baseline below the point.
 */
const LABEL = {
  system: { radius: 8, fontSize: 15, y: 24 },
  centre: { radius: 19, fontSize: 18, y: 38 },
};
/** A rough character width in em. jsdom cannot measure text, and an estimate is enough. */
const CHAR_WIDTH = 0.6;
/** Space kept around each box (viewBox units): half the width of the label's halo. */
const LABEL_GAP = 2;
const ARROWS: Partial<Record<string, ArrowDirection>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/**
 * The estimated boxes of a system's name and marker around its point on the screen (in viewBox
 * units). The text runs from about 0.8 em above the baseline (capitals) to 0.2 em below it
 * (descenders), so it stays clear of its own dot.
 */
function labelBoxes(name: string, [x, y]: [number, number], centre: boolean) {
  const { radius, fontSize, y: baseline } = centre ? LABEL.centre : LABEL.system;
  const width = name.length * fontSize * CHAR_WIDTH + 2 * LABEL_GAP;
  const top = y + baseline - 0.8 * fontSize - LABEL_GAP;
  const side = 2 * (radius + LABEL_GAP);
  return {
    box: { left: x - width / 2, top, width, height: fontSize + 2 * LABEL_GAP },
    marker: { left: x - side / 2, top: y - side / 2, width: side, height: side },
  };
}

function focusSystem(svg: SVGSVGElement | null, id: number) {
  svg?.querySelector<SVGGElement>(`[data-system="${String(id)}"]`)?.focus();
}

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
 *
 * Names that would overlap a name nearer the centre are hidden (until hovered or focused). They
 * are chosen again when a zoom or pan ends: one React render per gesture, none during it.
 *
 * The map is one Tab stop (a roving tabindex), starting at the centre. The arrow keys move to the
 * nearest system that way on the screen, skipping systems zoomed out of view; Home goes back to
 * the centre. If the focused system was panned out of view, the next arrow brings it back first.
 * After a re-centre from the map, the new centre takes the focus.
 */
export function StarMap({ neighborhood, onPick }: StarMapProps) {
  const { t } = useTranslation();
  const { start, box, systems, connections } = neighborhood;
  const hintId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const layerRef = useRef<SVGGElement>(null);
  // The zoom where the last gesture ended, for this centre; a new centre starts unzoomed. The
  // labels are placed in a render, so React state is plainer than toggling classes in the DOM.
  // A new box with the same centre would also reset the zoom but keep this; the server's box is
  // fixed, so that does not happen.
  const [settled, setSettled] = useState({ start, transform: zoomIdentity });
  const view = settled.start === start ? settled.transform : zoomIdentity;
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
    // Listened to after the reset above: a new centre needs no state update (see `view`).
    behaviour.on("end", ({ transform }: D3ZoomEvent<SVGSVGElement, unknown>) => {
      setSettled({ start, transform });
    });
    return () => {
      selection.on(".zoom", null);
      behaviour.on("end", null);
    };
  }, [behaviour, box.width, box.height, start]);

  const zoomBy = (factor: number) => {
    if (svgRef.current !== null) behaviour.scaleBy(select(svgRef.current), factor);
  };
  const reset = () => {
    if (svgRef.current !== null) behaviour.transform(select(svgRef.current), zoomIdentity);
  };

  const points = new Map(systems.flatMap((s) => (s.point === null ? [] : [[s.id, s.point]])));
  // The one system in the Tab order: the last one focused, or the centre for a new centre or when
  // that system left the map (fewer jumps).
  const [roving, setRoving] = useState({ start, id: start });
  const tabStop = roving.start === start && points.has(roving.id) ? roving.id : start;
  // The system picked on the map; it takes the focus once it is the centre.
  const picked = useRef<number | null>(null);
  // The system focused last, to notice when it leaves the map.
  const lastFocused = useRef<number | null>(null);
  const pick = (id: number) => {
    picked.current = id;
    onPick(id);
  };

  // Keeps the keyboard on the map when new data comes (the panel keeps this map while it loads):
  // a system picked here takes the focus once it is the centre, and a focused system that left
  // the map (fewer jumps) hands it to the centre. Focus elsewhere on the page is left alone.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    const active = document.activeElement;
    const free = active === null || active === document.body;
    const lost =
      lastFocused.current !== null &&
      svg?.querySelector(`[data-system="${String(lastFocused.current)}"]`) === null;
    if (
      svg !== null &&
      (svg.contains(active) || free) &&
      (picked.current === start || (free && lost))
    ) {
      focusSystem(svg, start);
    }
    picked.current = null;
  }, [start, systems]);

  // Where a system is now on the screen (in viewBox units), read from the zoom without a render.
  const onScreen = (id: number) => {
    const point = points.get(id);
    const svg = svgRef.current;
    if (point === undefined || svg === null) return null;
    const [x, y] = zoomTransform(svg).apply([point.x, point.y]);
    return { id, x, y };
  };
  // The letterbox margins beside the viewBox are not counted as in view.
  const inView = ({ x, y }: { x: number; y: number }) =>
    x >= 0 && x <= box.width && y >= 0 && y <= box.height;
  // Pans (at the same zoom) so the system is in view; one render when the pan ends.
  const panTo = (id: number) => {
    const point = points.get(id);
    if (point !== undefined && svgRef.current !== null) {
      behaviour.translateTo(select(svgRef.current), point.x, point.y);
    }
  };

  const onMapKey = (event: KeyboardEvent<SVGSVGElement>) => {
    const direction = ARROWS[event.key];
    if (event.key === "Home") {
      event.preventDefault(); // the keys would scroll the page
      focusSystem(svgRef.current, start);
      const centre = onScreen(start);
      if (centre !== null && !inView(centre)) panTo(start);
      return;
    }
    if (direction === undefined) return;
    event.preventDefault();
    const from = onScreen(tabStop);
    if (from === null) return;
    // The focused system was panned out of view: this arrow brings it back, the next one moves.
    if (!inView(from)) {
      panTo(tabStop);
      return;
    }
    const others = [...points.keys()].flatMap((id) => {
      const other = onScreen(id);
      return other !== null && inView(other) ? [other] : [];
    });
    const next = stepInDirection(from, others, direction);
    if (next !== null) focusSystem(svgRef.current, next);
  };
  const labelled = placeLabels(
    systems.flatMap(({ id, name, distance, point }): LabelCandidate[] =>
      point === null
        ? []
        : [
            {
              id,
              name,
              // Fewer jumps from the centre first; the centre's name always shows.
              rank: distance,
              always: id === start,
              ...labelBoxes(name, view.apply([point.x, point.y]), id === start),
            },
          ],
    ),
  );

  return (
    <div className={styles.frame}>
      {/* First in the DOM, so Tab reaches the buttons before the map. */}
      <ZoomControls
        onZoomIn={() => {
          zoomBy(ZOOM_STEP);
        }}
        onZoomOut={() => {
          zoomBy(1 / ZOOM_STEP);
        }}
        onReset={reset}
      />
      <p id={hintId} className={styles["visually-hidden"]}>
        {t("map.keys")}
      </p>
      <svg
        ref={svgRef}
        className={styles.map}
        viewBox={`0 0 ${String(box.width)} ${String(box.height)}`}
        preserveAspectRatio="xMidYMid meet"
        role="group"
        aria-label={t("map.label")}
        onKeyDown={onMapKey}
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
              // Every system is a button, so the arrow keys move between items of one kind. The
              // centre is marked as the current location, and pressing it does nothing.
              return (
                <g
                  key={id}
                  data-system={id}
                  role="button"
                  className={centre ? styles.centre : styles.system}
                  aria-label={name}
                  aria-current={centre ? "location" : undefined}
                  aria-describedby={hintId}
                  transform={`translate(${String(point.x)} ${String(point.y)})`}
                  tabIndex={id === tabStop ? 0 : -1}
                  // A press focuses the system too: one render, as the Tab stop moves to it.
                  onFocus={() => {
                    lastFocused.current = id;
                    if (id !== tabStop) setRoving({ start, id });
                  }}
                  onClick={() => {
                    if (!centre) pick(id);
                  }}
                  onKeyDown={(event: KeyboardEvent<SVGGElement>) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault(); // Space would scroll the page
                    if (!centre && !event.repeat) pick(id);
                  }}
                >
                  {/* Drawn around (0, 0), so the SCSS can undo the zoom around the system. */}
                  <g className={styles.marker}>
                    {/* A ring with a gap around the centre's circle. */}
                    {centre && <circle className={styles.ring} r={LABEL.centre.radius} />}
                    <circle
                      className={styles[securityBand]}
                      r={centre ? 11 : LABEL.system.radius}
                    />
                    <text
                      className={
                        labelled.has(id) ? styles.label : [styles.label, styles.hidden].join(" ")
                      }
                      y={centre ? LABEL.centre.y : LABEL.system.y}
                    >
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
