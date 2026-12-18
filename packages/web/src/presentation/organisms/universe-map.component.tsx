import type { SystemActivityDto } from "@yomawari/shared/activity";
import type { DiplomacyRelation } from "@yomawari/shared/diplomacy";
import { REPORT_MINUTES_DEFAULT } from "@yomawari/shared/settings";
import type { GangDto } from "@yomawari/shared/threat";
import type { UniverseFile } from "@yomawari/shared/universe";
import { easeCubicOut } from "d3-ease";
import { interpolateZoom, type ZoomView } from "d3-interpolate";
import { pointer, select } from "d3-selection";
import "d3-transition"; // selection.transition(), for the glides
import {
  type D3ZoomEvent,
  zoom,
  zoomIdentity,
  zoomTransform,
  type ZoomBehavior,
  type ZoomTransform,
} from "d3-zoom";
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  fitUnit,
  type MapView,
  MAX_ZOOM,
  outsideSystemNamesMargin,
  regionPoints,
  sameView,
  screenArea,
  SYSTEM_BASELINE,
  SYSTEM_NAMES_FROM,
  universeNames,
} from "../../domain/universe-names.service";
import {
  activityDotPaths,
  allDotsPath,
  type MapSystem,
  sovereigntyDotPaths,
  tileUniverseDots,
  universePaths,
} from "../../domain/universe-paths.service";
import { dotSize, nearestSystem } from "../../domain/universe-pick.service";
import { jumpDistance } from "../../domain/jump-distance.service";
import { panToKeep } from "../../domain/keep-in-view.service";
import type { RosterBridgeWarning } from "../../domain/roster-ansiblex.service";
import { placeReports } from "../../domain/report-layout.service";
import { ageMinutes, type KillRecord, newestEnemies, type Report } from "../../domain/report.value";
import { COAST_MS, coastBy, type DragMove, easeCoast } from "../../domain/drag-coast.service";
import { FollowToggle } from "../atoms/follow-toggle.component";
import { LocationNote } from "../atoms/location-note.component";
import { type MapColorMode, MapModeSwitch } from "../atoms/map-mode-switch.component";
import { type Pilot, PilotMarker } from "../atoms/pilot-marker.component";
import { TargetMarker, type TargetMarkerHandle } from "../atoms/target-marker.component";
import { ZoomControls } from "../atoms/zoom-controls.component";
import { ReportCard } from "../molecules/report-card.component";
import { ReportMarker } from "../molecules/report-marker.component";
import { SystemMenu } from "../molecules/system-menu.component";
import type { SystemMenuActions } from "../hooks/use-game-client.hook";
import { useMapHover } from "../hooks/use-map-hover.hook";
import { useMapView } from "../hooks/use-map-view.hook";
import type { PlayerLocation } from "../hooks/use-player-location.hook";
import type { UniverseState } from "../hooks/use-universe.hook";
import {
  type PlacedBridgeWarning,
  RosterBridgeWarningAccess,
  RosterBridgeWarningGlyphs,
} from "./roster-bridge-warnings.component";
import styles from "./universe-map.module.scss";

/** One press of a zoom button, and one notch of a mouse wheel. */
const ZOOM_STEP = 1.5;
/** How long a zoom by a button, a wheel notch or the search glides, in ms. */
const GLIDE_MS = 200;
const BANDS = ["high", "low", "null"] as const;
/** Sovereignty bands in paint order: unheld beneath held systems so sovereignty pops. */
const SOVEREIGNTY_BANDS = ["unheld", "neutral", "friendly", "hostile"] as const;
/** Activity bands in paint order: quiet beneath traffic/ratting and PvP hotspots. */
const ACTIVITY_BANDS = ["quiet", "busy", "hot", "flashpoint"] as const;
/**
 * The zoom the map goes to by itself: for a found system, the reset, and following from far out.
 * Two steps past where the system names start.
 */
const CLOSE_ZOOM = 24;
/** Where the map starts: two steps in from the whole universe. */
const FIRST_ZOOM = ZOOM_STEP ** 2;
/**
 * The ring's radius in screen pixels around a 4 px dot. The SCSS sets it from the dot's size
 * (CSS `r`); this attribute is the fallback where CSS `r` does not work.
 */
const RING_RADIUS = 9;

/** The same empty list every time, so the paths are not made again for nothing. */
const NO_JUMP_BRIDGES: readonly [number, number][] = [];
/** The same empty map every time, so sovereignty paths are not made again for nothing. */
const NO_SOVEREIGNTY: ReadonlyMap<number, DiplomacyRelation> = new Map();
/** The same empty map every time, so activity paths are not made again for nothing. */
const NO_ACTIVITY: ReadonlyMap<number, SystemActivityDto> = new Map();
/** The same empty list every time, so threat rings are not made again for nothing. */
const NO_GANGS: readonly GangDto[] = [];
/** Fallback radius (screen pixels) for a gang danger ring when CSS `r` is unsupported. */
const GANG_RING_RADIUS = 10;
/** A drag that moves the map farther than this (screen pixels) stops following the character. */
const UNFOLLOW_DRAG = 4;
const TILE_GEOMETRY_FROM = 512;
const NOT_LOCATED: PlayerLocation = { status: "unknown" };
const NO_BRIDGE_WARNINGS: readonly RosterBridgeWarning[] = [];
const NO_PILOTS: readonly Pilot[] = [];
const NO_REPORTS: readonly Report[] = [];
const NO_KILLS: readonly KillRecord[] = [];
/** How long the map's size must stay still before the names are placed for it, in ms. */
const RESIZE_SETTLE_MS = 100;

/** A k-space system on the map, with what its name and its region's name need. */
interface UniverseMapSystem extends MapSystem {
  name: string;
  regionId: number;
}

interface UniverseMapProps {
  universe: UniverseState;
  /** A disposable preview should not share the ordinary map's saved camera. */
  persistView?: boolean;
  /**
   * The user's Ansiblex jump bridges as pairs of system ids, drawn like gates but dashed. A pair
   * with an end that is not on the map is left out.
   */
  jumpBridges?: readonly (readonly [number, number])[];
  rosterBridgeWarnings?: readonly RosterBridgeWarning[];
  /** How system dots are coloured: by security band (default), sovereignty relation, or activity. */
  colorMode?: MapColorMode;
  /** Switches the dot colour mode; when given, the mode switch is shown at top-left. */
  onColorModeChange?: (mode: MapColorMode) => void;
  /** Sovereignty standing relations by system id, drawn when `colorMode` is `"sovereignty"`. */
  sovereigntyRelations?: ReadonlyMap<number, DiplomacyRelation>;
  /** Per-system activity statistics by system id, drawn when `colorMode` is `"activity"`. */
  activityBySystemId?: ReadonlyMap<number, SystemActivityDto>;
  /** Active gangs drawn as confidence-scaled danger rings when `colorMode` is `"threats"`. */
  gangs?: readonly GangDto[];
  /** Loading/failure state for the active colour mode, shown non-blockingly under the switch. */
  modeStatus?: "idle" | "loading" | "ok" | "failed";
  /** The selected system, ringed if it is in k-space. */
  selected: number | null;
  /**
   * A request to centre the map on a system at `CLOSE_ZOOM` (24x). A new object is a new request,
   * even for the same system again.
   */
  centreOn: { id: number } | null;
  /** Who was seen where lately; a system that is not on the map has no marker. */
  reports?: readonly Report[];
  /** The kills one by one, for the hover card. */
  killRecords?: readonly KillRecord[];
  /** The time the reports' ages are counted to. */
  now?: number;
  /** How long a report stays, in minutes. */
  reportMinutes?: number;
  /** Whether a system without a report really had none. */
  reportsComplete?: boolean;
  /** The reports cannot tell the logged-in character's friends apart. */
  contactsMissing?: boolean;
  /** The system search, shown first among the buttons over the map. */
  search?: ReactNode;
  /** What the menu of a system can do; without it the map has no menu. */
  menu?: SystemMenuActions;
  /** A click picked the system whose dot is nearest to it (the parent selects it). */
  onPick: (id: number) => void;
  /** Where the logged-in character is: what the map follows, or a note says why it cannot. */
  player?: PlayerLocation;
  /** The pilots marked on the map; one whose system is not on the map has no marker. */
  pilots?: readonly Pilot[];
  /** Whether the map moves to the character when first located and whenever the system changes. */
  following?: boolean;
  /** Explicit follow target system, independent of the player marker (null while unproven). */
  followSystemId?: number | null;
  /** The follow toggle was pressed, or a drag moved the map away. */
  onFollowingChange?: (following: boolean) => void;
}

/**
 * The names on the map. Memoized: they are hundreds of elements, and only a move of the map changes
 * them, while the map is drawn again with each answer of the kill reports.
 */
const MapNames = memo(function MapNames({ names }: { names: ReturnType<typeof universeNames> }) {
  return (
    // Decorative: the map is one picture, and its label says what it is.
    <g className={`${styles.names ?? ""} ${styles[names.kind] ?? ""}`} aria-hidden="true">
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
  );
});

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

/** Notches of a mouse wheel in a wheel event: 100 px, 3 lines (Firefox) or a page each. */
function wheelNotches(event: WheelEvent): number {
  return -event.deltaY / (event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : 100);
}

/**
 * Whole mouse-wheel notches in a wheel event: a notch of 125 px or 111 px (Windows display scaling,
 * browser zoom) is still one. 0 for a pinch (ctrlKey) and for a trackpad's small steps (under half
 * a notch).
 */
function wheelSteps(event: WheelEvent): number {
  const notches = wheelNotches(event);
  if (event.ctrlKey || Math.abs(notches) < 0.5) return 0;
  return Math.sign(notches) * Math.max(1, Math.round(Math.abs(notches)));
}

/**
 * The wheel's zoom for d3-zoom (`wheelDelta`, as a power of 2): one notch is one button press
 * (`ZOOM_STEP`). A pinch and a trackpad's small steps keep d3-zoom's default rate: scaled up as
 * much, they would race.
 */
function wheelDelta(event: WheelEvent): number {
  const steps = wheelSteps(event);
  if (steps !== 0) return steps * Math.log2(ZOOM_STEP);
  const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
  return -event.deltaY * unit * (event.ctrlKey ? 10 : 1);
}

/** Whether an event of d3-zoom is a move of a drag (a mouse or one finger). */
function isDragMove(event: unknown): boolean {
  if (!(event instanceof Event)) return false;
  if (event.type === "mousemove") return true;
  if (event.type !== "touchmove") return false;
  return !("touches" in event) || (event as TouchEvent).touches.length === 1;
}

/** Whether an event of d3-zoom ends a drag. */
function isDragEnd(event: unknown): boolean {
  return event instanceof Event && (event.type === "mouseup" || event.type === "touchend");
}

/** Whether an event of d3-zoom is the mouse button or a finger going down. */
function isPress(event: unknown): boolean {
  return event instanceof Event && (event.type === "mousedown" || event.type === "touchstart");
}

/** Whether an event of d3-zoom is the button or the last finger coming up (or being cancelled). */
function isRelease(event: unknown): boolean {
  return isDragEnd(event) || (event instanceof Event && event.type === "touchcancel");
}

/** Whether zooms glide: only when the browser reports no preference for reduced motion. */
function glides(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: no-preference)").matches
  );
}

/**
 * Whether a wheel event is a mouse-wheel notch that glides (handled by the map). A trackpad's
 * small steps and a pinch are left to d3-zoom, which follows them at once.
 */
function glidesWheel(event: WheelEvent): boolean {
  return wheelSteps(event) !== 0 && glides();
}

type MapZoom = ZoomBehavior<SVGSVGElement, unknown>;

interface GlideTarget {
  transform: ZoomTransform;
  /** True for drag inertia: a zoom or reset during it starts from where the map is now. */
  coast: boolean;
}

interface GlideOptions {
  duration: number;
  ease: (t: number) => number;
  coast?: boolean;
}

/**
 * Where a zoom step starts from: the target of a running zoom glide (so fast notches add up), or
 * the map's current transform (at rest, or while coasting after a drag).
 */
function glideFrom(svg: SVGSVGElement, target: RefObject<GlideTarget | null>): ZoomTransform {
  return target.current !== null && !target.current.coast
    ? target.current.transform
    : zoomTransform(svg);
}

/**
 * The path of a glide: a pan (the same scale, as the inertia after a drag) goes straight, and a
 * zoom keeps d3-zoom's smooth path (`interpolateZoom`), which would zoom out a little on a pan.
 */
function panStraight(a: ZoomView, b: ZoomView): (t: number) => ZoomView {
  if (a[2] !== b[2]) return interpolateZoom(a, b);
  return (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2]];
}

/**
 * Moves the zoom to `next` around `point` (box units): at once when the user prefers less motion,
 * otherwise gliding there (d3-transition). While a glide runs, `target` holds where it heads, so a
 * step taken during it (fast wheel notches) starts from there and none is lost, and the names wait
 * for the last glide to end.
 */
function zoomTo(
  behaviour: MapZoom,
  svg: SVGSVGElement,
  target: RefObject<GlideTarget | null>,
  next: ZoomTransform,
  point?: [number, number],
  glide: GlideOptions = { duration: GLIDE_MS, ease: easeCubicOut },
) {
  if (!glides()) {
    behaviour.transform(select(svg), next, point);
    return;
  }
  // A fresh object per glide so two glides to the same transform (such as the `zoomIdentity`
  // singleton) do not clear each other's target when the first is interrupted.
  const entry: GlideTarget = { transform: next, coast: glide.coast ?? false };
  target.current = entry;
  // Listens before d3-zoom does, so the last glide clears `target` before its `end`. A newer glide
  // (or a drag, a wheel gesture of d3-zoom) interrupts this one, or cancels it if it has not
  // started yet.
  const transition = select(svg)
    .transition()
    .duration(glide.duration)
    .ease(glide.ease)
    .on("end interrupt cancel", () => {
      if (target.current === entry) target.current = null;
    });
  behaviour.transform(transition, next, point);
}

/** `transform`, moved back where the zoom may go (d3-zoom does this itself only for gestures). */
function constrained(behaviour: MapZoom, svg: SVGSVGElement, transform: ZoomTransform) {
  const extent = behaviour.extent().call(svg, undefined);
  return behaviour.constrain()(transform, extent, behaviour.translateExtent());
}

/** Zooms by `factor` around `point` (box units; the middle if none), from where a glide heads. */
function zoomBy(
  behaviour: MapZoom,
  svg: SVGSVGElement,
  target: RefObject<GlideTarget | null>,
  factor: number,
  point?: [number, number],
) {
  const box = behaviour.translateExtent();
  const [[left, top], [right, bottom]] = box;
  const at = point ?? [(left + right) / 2, (top + bottom) / 2];
  const from = glideFrom(svg, target);
  const [x, y] = from.invert(at);
  const [min, max] = behaviour.scaleExtent();
  const k = Math.min(Math.max(from.k * factor, min), max);
  const next = zoomIdentity.translate(at[0] - x * k, at[1] - y * k).scale(k);
  zoomTo(behaviour, svg, target, constrained(behaviour, svg, next), at);
}

/**
 * The view for the svg as it is now on the screen, under the zoom. `unit` is null until the map
 * has had a size.
 */
function viewOf(
  svg: SVGSVGElement,
  transform: ZoomTransform,
  box: { width: number; height: number },
  unit: number | null,
): MapView {
  const { k, x, y } = transform;
  const { width, height } = svg.getBoundingClientRect();
  return { k, x, y, ...screenArea(box, { width, height }, unit ?? undefined) };
}

/**
 * Shows the box at `unit` box units per screen pixel, whatever the svg's size: the viewBox is that
 * much of the box around its middle. So a resize crops or reveals around the middle of the map, and
 * nothing gets larger or smaller. Also sets what the zoom may do in this size: pan while the part
 * of the box on the screen stays in the box, and zoom out until the whole box shows. An svg with no
 * size is left as it is.
 */
function frameMap(
  behaviour: MapZoom,
  svg: SVGSVGElement,
  box: { width: number; height: number },
  unit: number,
) {
  const screen = svg.getBoundingClientRect();
  if (screen.width === 0 || screen.height === 0) return;
  const { left, top, width, height } = screenArea(box, screen, unit).area;
  // React sets the viewBox only when the universe's box changes, so it leaves this in place.
  svg.setAttribute("viewBox", [left, top, width, height].join(" "));
  svg.style.setProperty("--map-unit", String(unit));
  behaviour
    .extent([
      [Math.max(left, 0), Math.max(top, 0)],
      [Math.min(left + width, box.width), Math.min(top + height, box.height)],
    ])
    .scaleExtent([Math.min(1, unit / fitUnit(box, screen)), MAX_ZOOM]);
}

/**
 * Every k-space system and gate as SVG (ADR 0008): the gates, then the tiled dots of each
 * band, and the names on top. The user's Ansiblex jump bridges are one more path, dashed, right
 * after the gates. The strokes do not scale, so the zoom changes nothing but the
 * layer's transform, `--map-zoom` (which undoes the zoom on the names and the ring in the SCSS)
 * and `--map-dot` (the dots' size, `dotSize`). d3-zoom writes them straight to the DOM, with no
 * React render.
 *
 * The scale on the screen is the zoom over `--map-unit`, the box units per screen pixel: the fit of
 * the size the map first had, or had at the last reset. A change of size (the window, or a
 * separator being dragged) does not change it, it only crops or reveals the map around its middle
 * (`frameMap`). The names are placed again only when the size has settled: no React render per
 * pixel of a drag. The map starts one zoom step in from that fit.
 *
 * The names are chosen again when a zoom or pan ends, and once during a pan whenever the screen
 * leaves the margin around the last placed system names; zoom gestures never re-render mid-zoom.
 * Below about 10.7x (`SYSTEM_NAMES_FROM`) they are region names, from it the names of every
 * system in view and in the margin around it.
 *
 * Where the map is left is remembered in the browser and restored at the next visit; while
 * `following`, the first place of the character then takes it there at `CLOSE_ZOOM`.
 *
 * A click picks the nearest system (ADR 0008); the search (`search`) is the keyboard path to the
 * same systems (`centreOn`).
 *
 * Each of `reports` marks its system (`ReportMarker`): enemies seen there, by killmails or intel,
 * and enemies who lost a ship there. Which markers show details and which move follows the view where the last gesture
 * ended (`placeReports`).
 *
 * A right-click or long press on a system, or the Menu key or Shift+F10 for the ringed one, opens
 * its menu (`SystemMenu`). The system a mouse is over, by the same reach, is marked with its name
 * and a pointer cursor, and so is the system of the open menu (`TargetMarker`).
 *
 * A mouse resting on a system, or the keyboard focus on a reported one, shows its card
 * (`ReportCard`); a press or a move of the map takes it away. A touch only selects.
 *
 * Each of `pilots` is marked with its portrait and name. While `following`, the map glides to the
 * character (`player`) when it moves, keeping the zoom (from far out, to `CLOSE_ZOOM`), and
 * a drag stops following. When the map changes size (the dock below it opens or is resized), it
 * pans just enough for the selected system to stay in sight.
 */
function UniverseSvg({
  universe,
  jumpBridges = NO_JUMP_BRIDGES,
  rosterBridgeWarnings = NO_BRIDGE_WARNINGS,
  colorMode = "security",
  onColorModeChange,
  sovereigntyRelations = NO_SOVEREIGNTY,
  activityBySystemId = NO_ACTIVITY,
  gangs = NO_GANGS,
  modeStatus = "idle",
  persistView = true,
  selected,
  centreOn,
  search,
  menu,
  onPick,
  player = NOT_LOCATED,
  pilots = NO_PILOTS,
  reports = NO_REPORTS,
  killRecords = NO_KILLS,
  now = 0,
  reportMinutes = REPORT_MINUTES_DEFAULT,
  reportsComplete = false,
  contactsMissing = false,
  following = false,
  onFollowingChange,
  followSystemId,
}: Omit<UniverseMapProps, "universe"> & { universe: UniverseFile }) {
  const { t } = useTranslation();
  const { width, height } = universe.universeMapBox;
  const hintId = useId();
  const cardId = useId();
  const { shown, point, show, hide } = useMapHover();
  const frameRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const layerRef = useRef<SVGGElement>(null);
  // A pointer that moves more than 4 px is a drag, and d3-zoom swallows the click that follows.
  // The filter is d3-zoom's default, but leaves the wheel notches that glide to the map.
  const [behaviour] = useState(() =>
    zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, MAX_ZOOM])
      .clickDistance(4)
      .wheelDelta(wheelDelta)
      .interpolate(panStraight)
      .filter((event: WheelEvent) =>
        event.type === "wheel" ? !glidesWheel(event) : !event.ctrlKey && !event.button,
      ),
  );
  // Where a running glide heads (zoomTo), or null.
  const target = useRef<GlideTarget | null>(null);
  // True once the current drag has moved the map: following is over, and is switched off when the
  // drag ends (no React render during it).
  const draggedAway = useRef(false);
  // While the mouse button or a finger is down on the map, it does not move to the character; the
  // move waits here for the release.
  const held = useRef(false);
  const waitingMove = useRef<(() => void) | null>(null);
  // Box units per screen pixel (see above); null until the map has had a size.
  const unitRef = useRef<number | null>(null);
  // Where the map was left at the last visit, and how to remember where it is.
  const [leftAt, rememberView] = useMapView(persistView);
  // A view that has followed Local can reveal the system even after dragging away or logging out.
  const privateView = useRef(false);
  useLayoutEffect(() => {
    if (following && player.status === "located" && player.source === "local") {
      privateView.current = true;
    }
  }, [following, player]);
  // How a map that opens following the character first moves there: "fresh" to CLOSE_ZOOM,
  // "zoomed" at the zoom the user chose while the character was not located yet.
  const opening = useRef<"fresh" | "zoomed" | "done">(following ? "fresh" : "done");
  const userZoomed = useCallback(() => {
    if (opening.current === "fresh") opening.current = "zoomed";
  }, []);
  // The view where the last gesture ended; the names are placed for it in a render.
  const [view, setView] = useState<MapView>(() => ({
    k: 1,
    x: 0,
    y: 0,
    unit: 1,
    area: { left: 0, top: 0, width, height },
  }));

  const { regions, systems } = useMemo(() => {
    // J-space has no place on the map (universeMap is null there).
    const onMap = universe.systems.flatMap(
      ({ id, name, regionId, securityBand, universeMap }): UniverseMapSystem[] =>
        universeMap === null || securityBand === "wormhole"
          ? []
          : [{ id, name, regionId, ...universeMap, band: securityBand }],
    );
    return { regions: regionPoints(universe.regions, onMap), systems: onMap };
  }, [universe]);
  // Apart from the memo above: the jump bridges arrive later, and `systems` must keep its identity
  // (a new one would centre the map on a found system again).
  const paths = useMemo(
    () =>
      universePaths(
        systems,
        universe.stargates,
        jumpBridges.map(([from, to]) => ({ from, to })),
      ),
    [systems, universe.stargates, jumpBridges],
  );
  const dotPaths = useMemo(() => {
    if (colorMode === "sovereignty") {
      const dots = sovereigntyDotPaths(systems, sovereigntyRelations);
      return SOVEREIGNTY_BANDS.map((band) => ({ band, d: dots[band] }));
    }
    if (colorMode === "activity") {
      const dots = activityDotPaths(systems, activityBySystemId);
      return ACTIVITY_BANDS.map((band) => ({ band, d: dots[band] }));
    }
    if (colorMode === "threats") {
      return [{ band: "muted", d: allDotsPath(systems) }];
    }
    return BANDS.map((band) => ({ band, d: paths.dots[band] }));
  }, [colorMode, systems, sovereigntyRelations, activityBySystemId, paths.dots]);
  // At full-universe scale, smaller path bounds let Chromium avoid repainting off-screen
  // geometry on every drag frame. Keep small maps as simple paths.
  const tiledDots = useMemo(
    () =>
      dotPaths.flatMap(({ band, d }) => {
        const paths =
          systems.length > TILE_GEOMETRY_FROM
            ? tileUniverseDots(d, { width, height })
            : [{ tile: "all", d }];
        return paths.map((path) => ({ ...path, band }));
      }),
    [dotPaths, systems.length, width, height],
  );
  // Gang danger markers in the information layer (above dots, below selection ring & names).
  // Confidence decays linearly from 1 -> 0 over memoryWindow; floor opacity at 0.25 so aged
  // sightings stay subtly visible while clearly dimmer than fresh ones (docs/domain/gang-rules.md).
  const gangMarkers = useMemo(() => {
    if (colorMode !== "threats" || gangs.length === 0) return [];
    const byId = new Map(systems.map((system) => [system.id, system]));
    return gangs.flatMap((gang) => {
      const system = byId.get(gang.lastSystemId);
      if (system === undefined) return [];
      const clamped = Math.min(Math.max(gang.confidence, 0), 1);
      const opacity = Number((0.25 + 0.75 * clamped).toFixed(3));
      const intel = gang.lastSource === "intel";
      return [{ id: gang.id, x: system.x, y: system.y, opacity, intel }];
    });
  }, [colorMode, gangs, systems]);
  const names = useMemo(() => universeNames(view, regions, systems), [view, regions, systems]);
  const systemsById = useMemo(
    () => new Map(systems.map((system) => [system.id, system])),
    [systems],
  );
  const bridgeWarnings = useMemo(
    () =>
      rosterBridgeWarnings.flatMap((bridge) => {
        const from = systemsById.get(bridge.from);
        const to = systemsById.get(bridge.to);
        if (from === undefined || to === undefined) return [];
        return [
          {
            bridge,
            fromName: from.name,
            toName: to.name,
            x: (from.x + to.x) / 2,
            y: (from.y + to.y) / 2,
          },
        ];
      }),
    [rosterBridgeWarnings, systemsById],
  );
  const [bridgeReason, setBridgeReason] = useState<{
    warning: PlacedBridgeWarning;
    pinned: boolean;
  } | null>(null);
  const openBridgeReason =
    bridgeReason && bridgeWarnings.includes(bridgeReason.warning) ? bridgeReason : null;
  const bridgeInteraction = {
    warnings: bridgeWarnings,
    show: (warning: PlacedBridgeWarning) => {
      setBridgeReason((previous) =>
        previous?.pinned && bridgeWarnings.includes(previous.warning)
          ? previous
          : { warning, pinned: false },
      );
    },
    hide: () => {
      setBridgeReason((previous) => (previous?.pinned ? previous : null));
    },
    toggle: (warning: PlacedBridgeWarning) => {
      setBridgeReason((previous) =>
        previous?.warning === warning && previous.pinned ? null : { warning, pinned: true },
      );
    },
  };
  const markers = useMemo(
    () => placeReports(view, systemsById, reports),
    [view, systemsById, reports],
  );
  const ringed = useMemo(() => systems.find(({ id }) => id === selected), [systems, selected]);
  const playerId = player.status === "located" ? player.systemId : null;
  const here = useMemo(() => systems.find(({ id }) => id === playerId), [systems, playerId]);
  const marked = useMemo(() => {
    const countBySystem = new Map<number, number>();
    return pilots.flatMap((pilot) => {
      const system = systems.find(({ id }) => id === pilot.systemId);
      if (system === undefined) return [];
      const stackIndex = countBySystem.get(pilot.systemId) ?? 0;
      countBySystem.set(pilot.systemId, stackIndex + 1);
      return [{ pilot, system, stackIndex }];
    });
  }, [systems, pilots]);
  // For the zoom's listeners, which are set up once. With no known place there is nothing to
  // follow, so a drag then leaves the user's choice alone.
  const followTargetId = followSystemId === undefined ? playerId : followSystemId;
  const followRef = useRef({ following: false, onFollowingChange });
  useLayoutEffect(() => {
    followRef.current = { following: following && followTargetId !== null, onFollowingChange };
  }, [following, followTargetId, onFollowingChange]);
  // The system a right-click would act on is marked (TargetMarker), without rendering the map.
  const marker = useRef<TargetMarkerHandle>(null);
  // Where the mouse rests on the map, to mark anew when the map moves under it.
  const mouseAt = useRef<{ clientX: number; clientY: number } | null>(null);
  const aimAt = useCallback((svg: SVGSVGElement, system: UniverseMapSystem | null) => {
    marker.current?.point(system);
    svg.toggleAttribute("data-target", system !== null); // the pointer cursor (SCSS)
  }, []);
  // The system a click or a right-click at this place of the window picks.
  const systemAt = useCallback(
    (svg: SVGSVGElement, { clientX, clientY }: { clientX: number; clientY: number }) => {
      const { left, top } = svg.getBoundingClientRect();
      const view = viewOf(svg, zoomTransform(svg), { width, height }, unitRef.current);
      return nearestSystem(view, systems, { x: clientX - left, y: clientY - top });
    },
    [systems, width, height],
  );
  // For the zoom's listeners.
  const aimAgain = useRef<(svg: SVGSVGElement) => void>(() => {});
  useLayoutEffect(() => {
    aimAgain.current = (svg) => {
      if (mouseAt.current !== null) aimAt(svg, systemAt(svg, mouseAt.current));
    };
  }, [aimAt, systemAt]);
  // For the resize observer, which is set up once.
  const ringedRef = useRef(ringed);
  useLayoutEffect(() => {
    ringedRef.current = ringed;
  }, [ringed]);
  // J-space is in the universe file but not on the map; abyssal space is not even in the file.
  const offMapName =
    playerId !== null && here === undefined
      ? (universe.systems.find(({ id }) => id === playerId)?.name ?? null)
      : null;

  useLayoutEffect(() => {
    const svg = svgRef.current;
    const frame = frameRef.current;
    if (svg === null || frame === null) return;
    // Places the names again, unless nothing moved (a click without a drag also ends a gesture).
    // Only this effect sets the view, so it remembers the last one it set.
    let placed: MapView | null = null;
    const place = (transform: ZoomTransform) => {
      const next = viewOf(svg, transform, { width, height }, unitRef.current);
      if (placed !== null && sameView(placed, next)) return;
      // Not the view the map opens with, nor a change of its size alone.
      if (
        !privateView.current &&
        placed !== null &&
        (placed.k !== next.k || placed.x !== next.x || placed.y !== next.y)
      ) {
        rememberView(next);
      }
      placed = next;
      svg.style.setProperty("--map-unit", String(next.unit));
      setView(next);
    };
    const whole: [[number, number], [number, number]] = [
      [0, 0],
      [width, height],
    ];
    // The last moves of a drag (100 ms), for its inertia; and the zoom the variables are set for.
    let moves: DragMove[] = [];
    let shownZoom: number | null = null;
    // Where the map was when the gesture started, to tell how far a drag has moved it.
    let startedAt = zoomIdentity;
    behaviour
      .extent(whole)
      .translateExtent(whole)
      .on("start", ({ sourceEvent }: D3ZoomEvent<SVGSVGElement, unknown>) => {
        hide(); // the card would stay where its system was
        aimAt(svg, null);
        moves = [];
        startedAt = zoomTransform(svg);
        if (isPress(sourceEvent)) held.current = true;
      })
      .on("zoom", ({ transform, sourceEvent }: D3ZoomEvent<SVGSVGElement, unknown>) => {
        layerRef.current?.setAttribute("transform", transform.toString());
        // A pan keeps the zoom: no need to set (and restyle) the same values on every move.
        if (transform.k !== shownZoom) {
          // A pinch or a trackpad; buttons and wheel notches glide, with no source event.
          if (sourceEvent) userZoomed();
          shownZoom = transform.k;
          svg.style.setProperty("--map-zoom", String(transform.k));
          svg.style.setProperty("--map-dot", String(dotSize(transform.k)));
        }
        const dragMove = isDragMove(sourceEvent);
        if (dragMove) {
          const time = performance.now();
          moves = moves.filter((move) => time - move.time <= 100);
          moves.push({ time, x: transform.x, y: transform.y, k: transform.k });
          const moved = Math.hypot(transform.x - startedAt.x, transform.y - startedAt.y);
          if (followRef.current.following && moved > UNFOLLOW_DRAG * (placed?.unit ?? 1)) {
            draggedAway.current = true;
          }
        }
        // During a pan (drag or drag coast) in system-name mode, re-centre the buffered names once
        // whenever the screen leaves the margin covered by `placed`. Reuse `placed`'s screen area
        // here so a move inside the margin does not read layout.
        if (
          placed !== null &&
          (dragMove || target.current?.coast === true) &&
          outsideSystemNamesMargin(placed, {
            ...placed,
            k: transform.k,
            x: transform.x,
            y: transform.y,
          })
        ) {
          place(transform);
        }
      })
      .on("end", ({ transform, sourceEvent }: D3ZoomEvent<SVGSVGElement, unknown>) => {
        if (isRelease(sourceEvent)) {
          held.current = false;
          const move = waitingMove.current;
          waitingMove.current = null;
          if (draggedAway.current) {
            draggedAway.current = false;
            followRef.current.onFollowingChange?.(false);
          } else if (move !== null) {
            move(); // its own `end` places the names
            return;
          }
        }
        // A glide interrupted by a newer one ends too; the names wait for the last.
        if (target.current !== null) return;
        // A drag released while moving coasts on a little (not with less motion); the names are
        // placed when that glide ends.
        const unit = () => viewOf(svg, transform, { width, height }, unitRef.current).unit;
        const by =
          isDragEnd(sourceEvent) && glides() ? coastBy(moves, performance.now(), unit()) : null;
        if (by === null) {
          place(transform);
          return;
        }
        const coast = transform.translate(by.x / transform.k, by.y / transform.k);
        const end = constrained(behaviour, svg, coast);
        if (end.x === transform.x && end.y === transform.y && end.k === transform.k) {
          place(transform);
          return;
        }
        zoomTo(behaviour, svg, target, end, undefined, {
          duration: COAST_MS,
          ease: easeCoast,
          coast: true,
        });
      });
    // After the listener above, which may start a glide: the mark waits for the map to rest.
    behaviour.on("end.target", () => {
      if (target.current === null) aimAgain.current(svg);
    });
    // No double-click zoom: a click picks a system (10e-3b-2).
    // A wheel notch glides one step around the pointer.
    const selection = select(svg)
      .call(behaviour)
      .on("dblclick.zoom", null)
      .on(
        "wheel.glide",
        (event: WheelEvent) => {
          if (!glidesWheel(event)) return;
          event.preventDefault();
          userZoomed();
          zoomBy(behaviour, svg, target, ZOOM_STEP ** wheelSteps(event), pointer(event, svg));
        },
        { passive: false },
      );
    // The wheel over the zoom buttons (laid over the map) zooms the map too, instead of scrolling
    // the page: the same event, sent on to the svg. Not over what scrolls itself (`data-keeps-wheel`).
    const forwardWheel = (event: WheelEvent) => {
      if (event.target instanceof Node && svg.contains(event.target)) return;
      if (event.target instanceof Element && event.target.closest("[data-keeps-wheel]")) return;
      event.preventDefault();
      event.stopPropagation();
      svg.dispatchEvent(new WheelEvent(event.type, event));
    };
    frame.addEventListener("wheel", forwardWheel, { passive: false });
    // Ends at once, so the first names are placed for the svg's real size before the first paint.
    // In from the whole universe, around its middle.
    const out = (1 - FIRST_ZOOM) / 2;
    behaviour.transform(
      selection,
      zoomIdentity.translate(width * out, height * out).scale(FIRST_ZOOM),
    );
    // A new size of the svg changes the area on the screen, not the units per pixel. jsdom has no
    // ResizeObserver.
    let settled: ReturnType<typeof setTimeout> | undefined;
    // The size before the last change, to tell whether the new one cuts the ringed system off.
    let sized: { width: number; height: number } | null = null;
    const keepRinged = (size: { width: number; height: number }, unit: number) => {
      const before = sized;
      sized = { width: size.width, height: size.height };
      const system = ringedRef.current;
      if (before === null || system === undefined) return;
      // Where the map is, or is gliding to.
      const transform = glideFrom(svg, target);
      const [x, y] = transform.apply([system.x, system.y]);
      const box = { width, height };
      const by = panToKeep({ x, y }, screenArea(box, before, unit), screenArea(box, size, unit));
      if (by.x === 0 && by.y === 0) return;
      const moved = constrained(
        behaviour,
        svg,
        transform.translate(by.x / transform.k, by.y / transform.k),
      );
      if (target.current === null) behaviour.transform(selection, moved);
      else zoomTo(behaviour, svg, target, moved);
    };
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            // A map with no size (not laid out yet) places nothing: keep the last view.
            const size = svg.getBoundingClientRect();
            if (size.width === 0 || size.height === 0) return;
            unitRef.current ??= fitUnit({ width, height }, size);
            frameMap(behaviour, svg, { width, height }, unitRef.current);
            keepRinged(size, unitRef.current);
            clearTimeout(settled);
            settled = setTimeout(() => {
              place(zoomTransform(svg));
              aimAgain.current(svg);
            }, RESIZE_SETTLE_MS);
          });
    resize?.observe(svg);
    return () => {
      selection.on(".zoom", null).on(".glide", null);
      behaviour.on("start", null).on("zoom", null).on("end", null).on("end.target", null);
      // A glide still running would write to the svg after the map is gone.
      selection.interrupt();
      target.current = null;
      frame.removeEventListener("wheel", forwardWheel);
      resize?.disconnect();
      clearTimeout(settled);
    };
  }, [behaviour, width, height, hide, aimAt, rememberView, userZoomed]);

  // Back to where the map was left. After the effect above, which sets the zoom up.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (svg === null || leftAt === null) return;
    const { k, x, y } = leftAt;
    behaviour.transform(select(svg), zoomIdentity.translate(x, y).scale(k));
  }, [behaviour, leftAt]);
  // Centres the system at CLOSE_ZOOM, so its name shows. The zoom's `end` places the names.
  useEffect(() => {
    const svg = svgRef.current;
    const system = systems.find(({ id }) => id === centreOn?.id);
    if (svg === null || system === undefined) return;
    const centred = zoomIdentity
      .translate(width / 2 - system.x * CLOSE_ZOOM, height / 2 - system.y * CLOSE_ZOOM)
      .scale(CLOSE_ZOOM);
    // Near the edge of the box the system is centred as far as the extent allows, or the next
    // gesture would snap back.
    zoomTo(behaviour, svg, target, constrained(behaviour, svg, centred));
  }, [centreOn, systems, behaviour, width, height]);

  // Follows the character: runs when it is first located, when its system changes and when
  // following is switched on, never otherwise. The zoom stays, unless it is too far out to see
  // the names around.
  const followedId = following ? followTargetId : null;
  useEffect(() => {
    const svg = svgRef.current;
    const system = systems.find(({ id }) => id === followedId);
    if (svg === null || system === undefined) return;
    const move = () => {
      const now = glideFrom(svg, target).k;
      // A map that opens on the character does so at its own zoom, not at the one it was left at,
      // but never over a zoom the user has chosen since.
      const keeps =
        opening.current === "zoomed" ||
        (opening.current === "done" && now > SYSTEM_NAMES_FROM - 1e-3);
      const k = keeps ? now : CLOSE_ZOOM;
      opening.current = "done";
      const centred = zoomIdentity
        .translate(width / 2 - system.x * k, height / 2 - system.y * k)
        .scale(k);
      zoomTo(behaviour, svg, target, constrained(behaviour, svg, centred));
    };
    if (!held.current) {
      move();
      return;
    }
    waitingMove.current = move;
    return () => {
      waitingMove.current = null;
    };
  }, [followedId, systems, behaviour, width, height]);

  // d3-zoom swallows the click after a drag (clickDistance), so this is a click in place.
  const pick = (event: MouseEvent<SVGSVGElement>) => {
    const system = systemAt(event.currentTarget, event);
    if (system !== null) onPick(system.id);
  };

  // The system of the open menu. A key has no place on the map, so it names its system here.
  const [menuId, setMenuId] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const keyed = useRef<number | null>(null);
  const menuSystem = useMemo(() => {
    const system = universe.systems.find(({ id }) => id === menuId);
    if (system === undefined) return null;
    const regionName = universe.regions.find(({ id }) => id === system.regionId)?.name ?? null;
    return { ...system, regionName };
  }, [universe, menuId]);

  // Which system the menu about to open is of: the one a key named, else the one under the press.
  // Away from every system, no menu (and no long press).
  const aim = (event: MouseEvent<SVGSVGElement>) => {
    const id = keyed.current ?? systemAt(event.currentTarget, event)?.id;
    if (id === undefined) event.preventDefault();
    else setMenuId(id);
  };

  // The Menu key or Shift+F10: a right-click at the system's place, kept inside the map.
  const openMenuByKey = (event: KeyboardEvent, id: number | null) => {
    if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
    event.preventDefault(); // or the browser makes its own contextmenu event
    const svg = svgRef.current;
    const system = id === null ? undefined : systemsById.get(id);
    if (svg === null || system === undefined) return;
    const { point, frame } = cardAnchor(svg, system);
    const { left, top } = svg.getBoundingClientRect();
    const within = (value: number, size: number) => Math.min(Math.max(value, 0), size);
    keyed.current = system.id;
    svg.dispatchEvent(
      new window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: left + within(point.x, frame.width),
        clientY: top + within(point.y, frame.height),
      }),
    );
    keyed.current = null;
  };

  // Where a system is now in the frame, for its card.
  const cardAnchor = (svg: SVGSVGElement, system: { x: number; y: number }) => {
    const transform = zoomTransform(svg);
    const { unit, area } = viewOf(svg, transform, { width, height }, unitRef.current);
    const [px, py] = transform.apply([system.x, system.y]);
    const { width: shownWidth, height: shownHeight } = svg.getBoundingClientRect();
    return {
      point: { x: (px - area.left) / unit, y: (py - area.top) / unit },
      frame: { width: shownWidth, height: shownHeight },
    };
  };

  // The mouse only: a finger has no hover, and its tap selects.
  const hover = (event: PointerEvent<SVGSVGElement>) => {
    const svg = event.currentTarget;
    if (event.pointerType === "touch") {
      mouseAt.current = null;
      return;
    }
    mouseAt.current = { clientX: event.clientX, clientY: event.clientY };
    if (event.buttons !== 0) {
      hide();
      aimAt(svg, null);
      return;
    }
    const system = systemAt(svg, event);
    aimAt(svg, system);
    if (system === null) hide();
    else point(system.id, () => cardAnchor(svg, system));
  };

  const leave = (event: PointerEvent<SVGSVGElement>) => {
    mouseAt.current = null;
    aimAt(event.currentTarget, null);
    hide();
  };

  const focusReport = (id: number) => {
    const svg = svgRef.current;
    const system = systemsById.get(id);
    if (svg !== null && system !== undefined) show({ id, at: cardAnchor(svg, system) });
  };

  // The card of the hovered or focused system, with the report as it is now.
  const card = (() => {
    if (shown === null) return null;
    const system = universe.systems.find(({ id }) => id === shown.id);
    if (system === undefined) return null;
    return (
      <ReportCard
        id={cardId}
        system={system}
        constellationName={
          universe.constellations.find(({ id }) => id === system.constellationId)?.name ?? null
        }
        regionName={universe.regions.find(({ id }) => id === system.regionId)?.name ?? null}
        jumps={playerId === null ? null : jumpDistance(universe.stargates, playerId, system.id)}
        report={reports.find(({ systemId }) => systemId === system.id)}
        kills={killRecords.filter(({ systemId }) => systemId === system.id)}
        complete={reportsComplete}
        minutes={reportMinutes}
        at={shown.at}
      />
    );
  })();

  // Takes the fit of the map's size now as the scale's base, keeping the picture as it is (the
  // same transform, scaled around the middle of the box).
  const refit = (svg: SVGSVGElement) => {
    const before = unitRef.current;
    if (before === null) return;
    const size = svg.getBoundingClientRect();
    if (size.width === 0 || size.height === 0) return;
    const unit = fitUnit({ width, height }, size);
    if (unit === before) return;
    const by = unit / before;
    const { k, x, y } = zoomTransform(svg);
    unitRef.current = unit;
    frameMap(behaviour, svg, { width, height }, unit);
    behaviour.transform(
      select(svg),
      zoomIdentity
        .translate(width / 2 + (x - width / 2) * by, height / 2 + (y - height / 2) * by)
        .scale(k * by),
    );
  };

  // The reset goes to `CLOSE_ZOOM` of the map's size now (not to the whole universe, which a few
  // presses of zoom out reach), centred on the ringed system or else on the middle of the view.
  const resetView = (svg: SVGSVGElement) => {
    userZoomed();
    const [x, y] =
      ringed !== undefined
        ? [ringed.x, ringed.y]
        : glideFrom(svg, target).invert([width / 2, height / 2]);
    refit(svg);
    const next = zoomIdentity
      .translate(width / 2 - x * CLOSE_ZOOM, height / 2 - y * CLOSE_ZOOM)
      .scale(CLOSE_ZOOM);
    zoomTo(behaviour, svg, target, constrained(behaviour, svg, next));
  };

  const zoomByButton = (factor: number) => {
    userZoomed();
    if (svgRef.current !== null) zoomBy(behaviour, svgRef.current, target, factor);
  };

  return (
    <div ref={frameRef} className={styles.frame}>
      {onColorModeChange !== undefined && (
        <MapModeSwitch mode={colorMode} onChange={onColorModeChange} status={modeStatus} />
      )}
      <div className={styles.buttons}>
        {search}
        <ZoomControls
          onZoomIn={() => {
            zoomByButton(ZOOM_STEP);
          }}
          onZoomOut={() => {
            zoomByButton(1 / ZOOM_STEP);
          }}
          onReset={() => {
            if (svgRef.current !== null) resetView(svgRef.current);
          }}
        />
        {playerId !== null && onFollowingChange !== undefined && (
          <FollowToggle following={following} onChange={onFollowingChange} />
        )}
      </div>
      {/* The markers' text: the map is one picture, so it is said beside it. */}
      {marked.map(({ pilot, system }) => (
        <p key={pilot.characterId} className={styles["visually-hidden"]} role="status">
          {t("location.here", { name: pilot.name, system: system.name })}
        </p>
      ))}
      <div className={styles.notes}>
        {contactsMissing && <LocationNote note={{ kind: "contactsMissing" }} />}
        {player.status === "scopeMissing" && <LocationNote note={{ kind: "scopeMissing" }} />}
        {playerId !== null && here === undefined && (
          <LocationNote note={{ kind: "offMap", system: offMapName }} />
        )}
      </div>
      {/* The report markers' text, beside the picture like the pilots', and the keyboard's way to
          their cards; not announced on each poll. */}
      {markers.length > 0 && (
        <ul
          className={styles["visually-hidden"]}
          aria-label={t("report.label", { minutes: reportMinutes })}
        >
          {markers.map(({ report: { systemId, enemies, losses, intel } }) => {
            const system = systemsById.get(systemId)?.name ?? "";
            return (
              <li key={systemId}>
                <button
                  type="button"
                  aria-describedby={shown?.id === systemId ? cardId : undefined}
                  onFocus={() => {
                    focusReport(systemId);
                  }}
                  onBlur={hide}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") hide();
                    openMenuByKey(event, systemId);
                  }}
                  onClick={() => {
                    onPick(systemId);
                  }}
                >
                  {[
                    enemies !== null &&
                      t("report.summaryEnemies", {
                        system,
                        count: enemies.count,
                        minutes: ageMinutes(enemies.at, now),
                      }),
                    intel &&
                      t(intel.count === 0 ? "report.summaryIntelUnknown" : "report.summaryIntel", {
                        system,
                        count: intel.count,
                        minutes: ageMinutes(intel.at, now),
                      }),
                    intel?.notVisible && `${t("report.notVisible")}.`,
                    losses !== null &&
                      t("report.summaryLosses", {
                        system,
                        count: losses.count,
                        minutes: ageMinutes(losses.at, now),
                      }),
                  ]
                    .filter(Boolean)
                    .join(" ")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <RosterBridgeWarningAccess
        {...bridgeInteraction}
        opened={openBridgeReason?.warning}
        close={() => {
          setBridgeReason(null);
        }}
      />
      <p id={hintId} className={styles["visually-hidden"]}>
        {t("universe.hint")}
      </p>
      <SystemMenu
        system={menuSystem}
        actions={menu}
        onOpenChange={(open) => {
          setMenuOpen(open);
          if (!open) return;
          hide();
          // The open menu takes the mouse: its own system stays marked, by `held`.
          mouseAt.current = null;
          if (svgRef.current !== null) aimAt(svgRef.current, null);
        }}
      >
        <svg
          ref={svgRef}
          className={styles.map}
          viewBox={`0 0 ${String(width)} ${String(height)}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={t("universe.label")}
          aria-describedby={hintId}
          // For the keyboard's menu of the ringed system.
          tabIndex={menu === undefined ? undefined : 0}
          onKeyDown={(event) => {
            openMenuByKey(event, selected);
          }}
          onContextMenu={menu === undefined ? undefined : aim}
          // A long press opens the menu without a contextmenu event (iOS).
          onPointerDown={(event) => {
            if (menu !== undefined && event.pointerType !== "mouse") aim(event);
          }}
          onClick={pick}
          onPointerMove={hover}
          onPointerLeave={leave}
        >
          {/* The zoom sets this group's transform; React does not. */}
          <g ref={layerRef}>
            <path data-map-layer="stargates" className={styles.gates} d={paths.gates} />
            {/* Ansiblex jump bridges: the same layer as the gates, dashed (SCSS). */}
            {paths.jumpBridges !== "" && (
              <path
                data-map-layer="ansiblex"
                className={styles["jump-bridges"]}
                d={paths.jumpBridges}
              />
            )}
            {tiledDots.map(({ band, tile, d }) => (
              <path
                key={band + ":" + tile}
                data-map-dot-band={band}
                className={`${styles.dots ?? ""} ${styles[band] ?? ""}`}
                d={d}
              />
            ))}
            {/* Information layer: active gang danger rings scaled in screen pixels, opacity by confidence. */}
            {gangMarkers.map(({ id, x, y, opacity, intel }) => (
              <g
                key={id}
                className={`${styles["gang-ring"] ?? ""} ${intel ? (styles["gang-intel"] ?? "") : ""}`}
                transform={`translate(${String(x)} ${String(y)})`}
                style={{ "--gang-opacity": opacity } as CSSProperties}
                aria-hidden="true"
              >
                <circle r={GANG_RING_RADIUS} />
              </g>
            ))}
            {/* Above the dots and below the names; sized in screen pixels around the dot (SCSS). */}
            {ringed !== undefined && (
              <g
                className={styles.ring}
                data-testid="selected-ring"
                transform={`translate(${String(ringed.x)} ${String(ringed.y)})`}
                aria-hidden="true"
              >
                <circle r={RING_RADIUS} />
              </g>
            )}
            {/* Information layer: under the names, so that system names stay readable. */}
            {markers.map(({ report, x, y, detailed, orbiting }) => (
              <ReportMarker
                key={report.systemId}
                report={report}
                now={now}
                minutes={reportMinutes}
                x={x}
                y={y}
                detailed={detailed}
                orbiting={orbiting}
              />
            ))}
            <MapNames names={names} />
            {/* On top, so that nothing hides a pilot of the viewer's. */}
            {marked.map(({ pilot, system, stackIndex }) => (
              <PilotMarker
                stackIndex={stackIndex}
                raised={markers.some(
                  ({ report, detailed }) =>
                    detailed && newestEnemies(report) !== null && report.systemId === system.id,
                )}
                key={pilot.characterId}
                characterId={pilot.characterId}
                name={pilot.name}
                x={system.x}
                y={system.y}
              />
            ))}
            <RosterBridgeWarningGlyphs {...bridgeInteraction} />
            {/* Over everything, so that it reads among crowded neighbours. */}
            <TargetMarker
              ref={marker}
              held={menuOpen && menuId !== null ? (systemsById.get(menuId) ?? null) : null}
            />
          </g>
        </svg>
      </SystemMenu>
      {card}
    </div>
  );
}
