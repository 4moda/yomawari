import type { UniverseFile } from "@yomawari/shared/universe";
import { select } from "d3-selection";
import { type D3ZoomEvent, zoom, zoomIdentity, zoomTransform, type ZoomTransform } from "d3-zoom";
import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type MapView,
  regionPoints,
  sameView,
  screenArea,
  SYSTEM_BASELINE,
  universeNames,
} from "../../domain/universe-names.service";
import { type MapSystem, universePaths } from "../../domain/universe-paths.service";
import { ZoomControls } from "../atoms/zoom-controls.component";
import type { UniverseState } from "../hooks/use-universe.hook";
import styles from "./universe-map.module.scss";

/** The zoom runs from the whole universe (1x) to 16x (ADR 0008). */
const MAX_ZOOM = 16;
/** One press of a zoom button. */
const ZOOM_STEP = 1.5;
const BANDS = ["high", "low", "null"] as const;

/** A k-space system on the map, with what its name and its region's name need. */
interface UniverseMapSystem extends MapSystem {
  name: string;
  regionId: number;
}

/** The universe map, or a message while the universe file loads or after it fails. */
export function UniverseMap({ universe }: { universe: UniverseState }) {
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
  return <UniverseSvg universe={universe.value} />;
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
 * it. Below 4x they are region names, from 4x the names of the systems in view.
 */
function UniverseSvg({ universe }: { universe: UniverseFile }) {
  const { t } = useTranslation();
  const { width, height } = universe.universeMapBox;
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
            place(zoomTransform(svg));
          });
    resize?.observe(svg);
    return () => {
      selection.on(".zoom", null);
      behaviour.on("end", null);
      resize?.disconnect();
    };
  }, [behaviour, width, height]);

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
      <svg
        ref={svgRef}
        className={styles.map}
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={t("universe.label")}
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
