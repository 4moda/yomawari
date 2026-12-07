import type { UniverseFile } from "@yomawari/shared/universe";
import { select } from "d3-selection";
import { type D3ZoomEvent, zoom, zoomIdentity } from "d3-zoom";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type MapSystem, universePaths } from "../../domain/universe-paths.service";
import { ZoomControls } from "../atoms/zoom-controls.component";
import type { UniverseState } from "../hooks/use-universe.hook";
import styles from "./universe-map.module.scss";

/** The zoom runs from the whole universe (1x) to 16x (ADR 0008). */
const MAX_ZOOM = 16;
/** One press of a zoom button. */
const ZOOM_STEP = 1.5;
const BANDS = ["high", "low", "null"] as const;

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

/**
 * Every k-space system and gate as SVG, in four paths (ADR 0008): the gates, then the dots of each
 * band. The strokes do not scale, so the zoom changes nothing but the layer's transform and
 * `--map-zoom` (which sizes the dots in the SCSS). d3-zoom writes both straight to the DOM, with no
 * React render.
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

  const paths = useMemo(() => {
    // J-space has no place on the map (universeMap is null there).
    const systems = universe.systems.flatMap(({ id, securityBand, universeMap }): MapSystem[] =>
      universeMap === null || securityBand === "wormhole"
        ? []
        : [{ id, ...universeMap, band: securityBand }],
    );
    return universePaths(systems, universe.stargates);
  }, [universe]);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (svg === null) return;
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
      });
    // No double-click zoom: a click will pick a system (10e-3b), as on the neighbourhood map.
    const selection = select(svg).call(behaviour).on("dblclick.zoom", null);
    behaviour.transform(selection, zoomIdentity);
    return () => {
      selection.on(".zoom", null);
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
        </g>
      </svg>
    </div>
  );
}
