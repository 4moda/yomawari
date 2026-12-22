import type { SystemActivityDto } from "@yomawari/shared/activity";
import type { DiplomacyRelation } from "@yomawari/shared/diplomacy";
import { REPORT_MINUTES_DEFAULT } from "@yomawari/shared/settings";
import type { GangDto } from "@yomawari/shared/threat";
import type { UniverseFile } from "@yomawari/shared/universe";
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { regionPoints, SYSTEM_BASELINE, universeNames } from "../../domain/universe-names.service";
import {
  activityDotPaths,
  allDotsPath,
  type MapSystem,
  sovereigntyDotPaths,
  tileUniverseDots,
  universePaths,
} from "../../domain/universe-paths.service";
import { nearestSystem } from "../../domain/universe-pick.service";
import { jumpDistance } from "../../domain/jump-distance.service";
import { ZOOM_STEP } from "../../domain/map-input.service";
import type { RosterBridgeWarning } from "../../domain/roster-ansiblex.service";
import { placeReports } from "../../domain/report-layout.service";
import { ageMinutes, type KillRecord, newestEnemies, type Report } from "../../domain/report.value";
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
import type { PlayerLocation } from "../hooks/use-player-location.hook";
import type { UniverseState } from "../hooks/use-universe.hook";
import { useUniverseZoom } from "../hooks/use-universe-zoom.hook";
import {
  type PlacedBridgeWarning,
  RosterBridgeWarningAccess,
  RosterBridgeWarningGlyphs,
} from "./roster-bridge-warnings.component";
import styles from "./universe-map.module.scss";

const BANDS = ["high", "low", "null"] as const;
/** Sovereignty bands in paint order: unheld beneath held systems so sovereignty pops. */
const SOVEREIGNTY_BANDS = ["unheld", "neutral", "friendly", "hostile"] as const;
/** Activity bands in paint order: quiet beneath traffic/ratting and PvP hotspots. */
const ACTIVITY_BANDS = ["quiet", "busy", "hot", "flashpoint"] as const;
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
const TILE_GEOMETRY_FROM = 512;
const NOT_LOCATED: PlayerLocation = { status: "unknown" };
const NO_BRIDGE_WARNINGS: readonly RosterBridgeWarning[] = [];
const NO_PILOTS: readonly Pilot[] = [];
const NO_REPORTS: readonly Report[] = [];
const NO_KILLS: readonly KillRecord[] = [];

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
  const systemsById = useMemo(
    () => new Map(systems.map((system) => [system.id, system])),
    [systems],
  );
  const ringed = useMemo(() => systems.find(({ id }) => id === selected), [systems, selected]);
  const playerId = player.status === "located" ? player.systemId : null;
  const here = useMemo(() => systems.find(({ id }) => id === playerId), [systems, playerId]);
  const followTargetId = followSystemId === undefined ? playerId : followSystemId;
  const followTarget = useMemo(
    () => systems.find(({ id }) => id === followTargetId),
    [systems, followTargetId],
  );
  const centreTarget = useMemo(
    () => systems.find(({ id }) => id === centreOn?.id),
    [systems, centreOn],
  );
  // The system a right-click would act on is marked (TargetMarker), without rendering the map.
  const marker = useRef<TargetMarkerHandle>(null);
  // Where the mouse rests on the map, to mark anew when the map moves under it.
  const mouseAt = useRef<{ clientX: number; clientY: number } | null>(null);
  const aimAt = useCallback((svg: SVGSVGElement, system: UniverseMapSystem | null) => {
    marker.current?.point(system);
    svg.toggleAttribute("data-target", system !== null); // the pointer cursor (SCSS)
  }, []);
  // For the zoom's listeners, updated once `viewAt` is wired below.
  const aimAgain = useRef<(svg: SVGSVGElement) => void>(() => {});
  const onGestureStart = useCallback(
    (svg: SVGSVGElement) => {
      hide();
      aimAt(svg, null);
    },
    [hide, aimAt],
  );
  const onRest = useCallback((svg: SVGSVGElement) => {
    aimAgain.current(svg);
  }, []);
  const box = useMemo(() => ({ width, height }), [width, height]);
  const { view, viewAt, zoomByButton, resetView } = useUniverseZoom({
    frameRef,
    svgRef,
    layerRef,
    box,
    persistView,
    following,
    followTargetId,
    followTarget,
    isPrivateFollow: following && player.status === "located" && player.source === "local",
    onFollowingChange,
    centreOn,
    centreTarget,
    ringed,
    onGestureStart,
    onRest,
  });
  const names = useMemo(() => universeNames(view, regions, systems), [view, regions, systems]);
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
  // The system a click or a right-click at this place of the window picks.
  const systemAt = useCallback(
    (svg: SVGSVGElement, { clientX, clientY }: { clientX: number; clientY: number }) => {
      const { left, top } = svg.getBoundingClientRect();
      return nearestSystem(viewAt(svg), systems, { x: clientX - left, y: clientY - top });
    },
    [viewAt, systems],
  );
  useLayoutEffect(() => {
    aimAgain.current = (svg) => {
      if (mouseAt.current !== null) aimAt(svg, systemAt(svg, mouseAt.current));
    };
  }, [aimAt, systemAt]);
  // J-space is in the universe file but not on the map; abyssal space is not even in the file.
  const offMapName =
    playerId !== null && here === undefined
      ? (universe.systems.find(({ id }) => id === playerId)?.name ?? null)
      : null;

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

  // Where a system is now in the frame, for its card.
  const cardAnchor = (svg: SVGSVGElement, system: { x: number; y: number }) => {
    const liveView = viewAt(svg);
    const { unit, area } = liveView;
    const px = system.x * liveView.k + liveView.x;
    const py = system.y * liveView.k + liveView.y;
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
          onReset={resetView}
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
