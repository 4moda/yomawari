import type { UniverseFile } from "@yomawari/shared/universe";
import { select } from "d3-selection";
import { type D3ZoomEvent, zoom, zoomIdentity, zoomTransform, type ZoomTransform } from "d3-zoom";
import {
  type CSSProperties,
  type MouseEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  type MapView,
  MAX_ZOOM,
  regionPoints,
  sameView,
  screenArea,
  SYSTEM_BASELINE,
  universeNames,
} from "../../domain/universe-names.service";
import { type MapSystem, universePaths } from "../../domain/universe-paths.service";
import { nearestSystem } from "../../domain/universe-pick.service";
import { ZoomControls } from "../atoms/zoom-controls.component";
import type { UniverseState } from "../hooks/use-universe.hook";
import styles from "./universe-map.module.scss";

/** One press of a zoom button. */
const ZOOM_STEP = 1.5;
const BANDS = ["high", "low", "null"] as const;
/** The ring around the selected system, in screen pixels. */
const RING_RADIUS = 9;

/** A k-space system on the map, with what its name and its region's name need. */
interface UniverseMapSystem extends MapSystem {
  name: string;
  regionId: number;
}

interface UniverseMapProps {
  universe: UniverseState;
  /** The selected system (the neighbourhood's centre), ringed if it is in k-space. */
  selected: number | null;
  /**
   * A request to centre the map on a system at 16x. A new object is a new request, even for the
   * same system again.
   */
  centreOn: { id: number } | null;
  /** A click picked the system whose dot is nearest to it. */
  onPick: (id: number) => void;
}

/** The universe map, or a message while the universe file loads or after it fails. */
export function UniverseMap({ universe, ...props }: UniverseMapProps) {
  const { t } = useTranslation();

  if (universe.status === "loading") {
    return (
      <p className={styles.message} role="status">
        {t("universe.loading")}
      </p>
    );
  }
  if (universe.status === "error") {
    return (
      <p className={styles.message} role="alert">
        {t("universe.failed")}
      </p>
    );
  }
  return <UniverseSvg universe={universe.value} {...props} />;
}

/** The view for the svg as it is now on the screen, under the zoom. */
function viewOf(
  svg: SVGSVGElement,
  transform: ZoomTransform,
  box: { width: number; height: number },
): MapView {
  const { k, x, y } = transform;
  const { width, height } = svg.getBoundingClientRect();
  return { k, x, y, ...screenArea(box, { width, height }) };
}

/**
 * Every k-space system and gate as SVG, in four paths (ADR 0008): the gates, then the dots of each
 * band, and the names on top. The strokes do not scale, so the zoom changes nothing but the
 * layer's transform and `--map-zoom` (which sizes the dots and undoes the zoom on the names in the
 * SCSS). d3-zoom writes both straight to the DOM, with no React render.
 *
 * The names are chosen again when a zoom or pan ends: one React render per gesture, none during
 * it. Below the full zoom (16x) they are region names, at it the names of every system in view.
 *
 * A click picks the nearest system (ADR 0008); the search is the keyboard path to the same
 * systems (`centreOn`).
 */
function UniverseSvg({
  universe,
  selected,
  centreOn,
  onPick,
}: Omit<UniverseMapProps, "universe"> & { universe: UniverseFile }) {
  const { t } = useTranslation();
  const { width, height } = universe.universeMapBox;
  const hintId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const layerRef = useRef<SVGGElement>(null);
  // A pointer that moves more than 4 px is a drag, and d3-zoom swallows the click that follows.
  const [behaviour] = useState(() =>
    zoom<SVGSVGElement, unknown>().scaleExtent([1, MAX_ZOOM]).clickDistance(4),
  );
  // The view where the last gesture ended; the names are placed for it in a render.
  const [view, setView] = useState<MapView>(() => ({
    k: 1,
    x: 0,
    y: 0,
    unit: 1,
    area: { left: 0, top: 0, width, height },
  }));

  const { paths, regions, systems } = useMemo(() => {
    // J-space has no place on the map (universeMap is null there).
    const onMap = universe.systems.flatMap(
      ({ id, name, regionId, securityBand, universeMap }): UniverseMapSystem[] =>
        universeMap === null || securityBand === "wormhole"
          ? []
          : [{ id, name, regionId, ...universeMap, band: securityBand }],
    );
    return {
      paths: universePaths(onMap, universe.stargates),
      regions: regionPoints(universe.regions, onMap),
      systems: onMap,
    };
  }, [universe]);
  const names = useMemo(() => universeNames(view, regions, systems), [view, regions, systems]);
  const ringed = useMemo(() => systems.find(({ id }) => id === selected), [systems, selected]);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (svg === null) return;
    // Places the names again, unless nothing moved (a click without a drag also ends a gesture).
    // Only this effect sets the view, so it remembers the last one it set.
    let placed: MapView | null = null;
    const place = (transform: ZoomTransform) => {
      const next = viewOf(svg, transform, { width, height });
      if (placed !== null && sameView(placed, next)) return;
      placed = next;
      setView(next);
    };
    const whole: [[number, number], [number, number]] = [
      [0, 0],
      [width, height],
    ];
    behaviour
      .extent(whole)
      .translateExtent(whole)
      .on("zoom", ({ transform }: D3ZoomEvent<SVGSVGElement, unknown>) => {
        layerRef.current?.setAttribute("transform", transform.toString());
        svg.style.setProperty("--map-zoom", String(transform.k));
      })
      .on("end", ({ transform }: D3ZoomEvent<SVGSVGElement, unknown>) => {
        place(transform);
      });
    // No double-click zoom: a click will pick a system (10e-3b-2), as on the neighbourhood map.
    const selection = select(svg).call(behaviour).on("dblclick.zoom", null);
    // Ends at once, so the first names are placed for the svg's real size before the first paint.
    behaviour.transform(selection, zoomIdentity);
    // A new size of the svg changes the area on the screen and the units per pixel. jsdom has no
    // ResizeObserver.
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            // A hidden map (the neighbourhood view) has no size: keep the last view, as it shows
            // again at the same size.
            const { width: shownWidth, height: shownHeight } = svg.getBoundingClientRect();
            if (shownWidth === 0 || shownHeight === 0) return;
            place(zoomTransform(svg));
          });
    resize?.observe(svg);
    return () => {
      selection.on(".zoom", null);
      behaviour.on("end", null);
      resize?.disconnect();
    };
  }, [behaviour, width, height]);

  // Centres the system at the full zoom, so its name shows. The zoom's `end` places the names.
  useEffect(() => {
    const svg = svgRef.current;
    const system = systems.find(({ id }) => id === centreOn?.id);
    if (svg === null || system === undefined) return;
    const centred = zoomIdentity
      .translate(width / 2 - system.x * MAX_ZOOM, height / 2 - system.y * MAX_ZOOM)
      .scale(MAX_ZOOM);
    // zoom.transform does not keep to the translate extent by itself; near the edge of the box
    // the system is centred as far as the extent allows, or the next gesture would snap back.
    const whole: [[number, number], [number, number]] = [
      [0, 0],
      [width, height],
    ];
    behaviour.transform(select(svg), behaviour.constrain()(centred, whole, whole));
  }, [centreOn, systems, behaviour, width, height]);

  // d3-zoom swallows the click after a drag (clickDistance), so this is a click in place.
  const pick = (event: MouseEvent<SVGSVGElement>) => {
    const svg = event.currentTarget;
    const { left, top } = svg.getBoundingClientRect();
    const view = viewOf(svg, zoomTransform(svg), { width, height });
    const system = nearestSystem(view, systems, {
      x: event.clientX - left,
      y: event.clientY - top,
    });
    if (system !== null) onPick(system.id);
  };

  const zoomBy = (factor: number) => {
    if (svgRef.current !== null) behaviour.scaleBy(select(svgRef.current), factor);
  };

  return (
    <div className={styles.frame}>
      <ZoomControls
        onZoomIn={() => {
          zoomBy(ZOOM_STEP);
        }}
        onZoomOut={() => {
          zoomBy(1 / ZOOM_STEP);
        }}
        onReset={() => {
          if (svgRef.current !== null) behaviour.transform(select(svgRef.current), zoomIdentity);
        }}
      />
      <p id={hintId} className={styles["visually-hidden"]}>
        {t("universe.hint")}
      </p>
      <svg
        ref={svgRef}
        className={styles.map}
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={t("universe.label")}
        aria-describedby={hintId}
        onClick={pick}
      >
        {/* The zoom sets this group's transform; React does not. */}
        <g ref={layerRef}>
          <path className={styles.gates} d={paths.gates} />
          {BANDS.map((band) => (
            <path
              key={band}
              className={`${styles.dots ?? ""} ${styles[band] ?? ""}`}
              d={paths.dots[band]}
            />
          ))}
          {/* Above the dots and below the names; sized like the names (SCSS). */}
          {ringed !== undefined && (
            <g
              className={styles.ring}
              transform={`translate(${String(ringed.x)} ${String(ringed.y)})`}
              style={{ "--map-unit": view.unit } as CSSProperties}
              aria-hidden="true"
            >
              <circle r={RING_RADIUS} />
            </g>
          )}
          {/* Decorative: the map is one picture, and its label says what it is. */}
          <g
            className={`${styles.names ?? ""} ${styles[names.kind] ?? ""}`}
            style={{ "--map-unit": view.unit } as CSSProperties}
            aria-hidden="true"
          >
            {names.names.map(({ id, name, x, y }) => (
              <g key={id} transform={`translate(${String(x)} ${String(y)})`}>
                {/* Drawn around (0, 0), so the SCSS can undo the zoom around the point. */}
                {names.kind === "region" ? (
                  <text dy="0.3em">{name}</text>
                ) : (
                  <text y={SYSTEM_BASELINE}>{name}</text>
                )}
              </g>
            ))}
          </g>
        </g>
      </svg>
    </div>
  );
}
