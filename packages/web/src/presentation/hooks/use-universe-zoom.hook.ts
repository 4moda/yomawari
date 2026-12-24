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
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  COAST_MS,
  coastBy,
  type DragMove,
  easeCoast,
  recordDragMove,
} from "../../domain/drag-coast.service";
import {
  centreTransform,
  CLOSE_ZOOM,
  crossedUnfollowDrag,
  firstTransform,
  followZoom,
  frameBounds,
  GLIDE_MS,
  glideOrigin,
  type MapSize,
  type MapTransform,
  refitTransform,
  wheelDelta,
  wheelSteps,
  ZOOM_STEP,
  zoomAround,
} from "../../domain/map-input.service";
import { panToKeep } from "../../domain/keep-in-view.service";
import {
  fitUnit,
  type MapView,
  MAX_ZOOM,
  outsideSystemNamesMargin,
  sameView,
  screenArea,
} from "../../domain/universe-names.service";
import { dotSize } from "../../domain/universe-pick.service";
import { useMapView } from "./use-map-view.hook";

/** How long the map's size must stay still before the names are placed for it, in ms. */
const RESIZE_SETTLE_MS = 100;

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

function toZoomTransform({ k, x, y }: MapTransform): ZoomTransform {
  return zoomIdentity.translate(x, y).scale(k);
}

/**
 * Where a zoom step starts from: the target of a running zoom glide (so fast notches add up), or
 * the map's current transform (at rest, or while coasting after a drag).
 */
function glideFrom(svg: SVGSVGElement, target: RefObject<GlideTarget | null>): ZoomTransform {
  return glideOrigin(zoomTransform(svg), target.current);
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
  const [[left, top], [right, bottom]] = behaviour.translateExtent();
  const at: [number, number] = point ?? [(left + right) / 2, (top + bottom) / 2];
  const next = zoomAround(glideFrom(svg, target), factor, at, behaviour.scaleExtent());
  zoomTo(behaviour, svg, target, constrained(behaviour, svg, toZoomTransform(next)), at);
}

/**
 * The view for the svg as it is now on the screen, under the zoom. `unit` is null until the map
 * has had a size.
 */
function viewOf(
  svg: SVGSVGElement,
  transform: ZoomTransform,
  box: MapSize,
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
function frameMap(behaviour: MapZoom, svg: SVGSVGElement, box: MapSize, unit: number) {
  const bounds = frameBounds(box, svg.getBoundingClientRect(), unit);
  if (bounds === null) return;
  const { left, top, width, height } = bounds.area;
  // React sets the viewBox only when the universe's box changes, so it leaves this in place.
  svg.setAttribute("viewBox", [left, top, width, height].join(" "));
  svg.style.setProperty("--map-unit", String(unit));
  behaviour.extent(bounds.extent).scaleExtent(bounds.scaleExtent);
}

interface UseUniverseZoomOptions {
  frameRef: RefObject<HTMLDivElement | null>;
  svgRef: RefObject<SVGSVGElement | null>;
  layerRef: RefObject<SVGGElement | null>;
  box: MapSize;
  persistView: boolean;
  following: boolean;
  followTargetId: number | null;
  followTarget: { x: number; y: number } | undefined;
  isPrivateFollow: boolean;
  onFollowingChange?: ((following: boolean) => void) | undefined;
  centreOn: { id: number } | null;
  centreTarget: { x: number; y: number } | undefined;
  ringed: { x: number; y: number } | undefined;
  onGestureStart: (svg: SVGSVGElement) => void;
  onRest: (svg: SVGSVGElement) => void;
}

/**
 * Owns d3-zoom registration, teardown, glide transitions, wheel forwarding, ResizeObserver,
 * view persistence, and camera actions (centre, follow, reset, show all, zoom buttons) for the universe map.
 */
export function useUniverseZoom({
  frameRef,
  svgRef,
  layerRef,
  box,
  persistView,
  following,
  followTargetId,
  followTarget,
  isPrivateFollow,
  onFollowingChange,
  centreOn,
  centreTarget,
  ringed,
  onGestureStart,
  onRest,
}: UseUniverseZoomOptions) {
  const { width, height } = box;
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
  // Box units per screen pixel; null until the map has had a size.
  const unitRef = useRef<number | null>(null);
  // Where the map was left at the last visit, and how to remember where it is.
  const [leftAt, rememberView] = useMapView(persistView);
  // A view that has followed Local can reveal the system even after dragging away or logging out.
  const privateView = useRef(false);
  useLayoutEffect(() => {
    if (isPrivateFollow) privateView.current = true;
  }, [isPrivateFollow]);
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

  // For the zoom's listeners, which are set up once. With no known place there is nothing to
  // follow, so a drag then leaves the user's choice alone.
  const followRef = useRef({ following: false, onFollowingChange });
  useLayoutEffect(() => {
    followRef.current = { following: following && followTargetId !== null, onFollowingChange };
  }, [following, followTargetId, onFollowingChange]);
  const ringedRef = useRef(ringed);
  useLayoutEffect(() => {
    ringedRef.current = ringed;
  }, [ringed]);
  const gestureStartRef = useRef(onGestureStart);
  useLayoutEffect(() => {
    gestureStartRef.current = onGestureStart;
  }, [onGestureStart]);
  const restRef = useRef(onRest);
  useLayoutEffect(() => {
    restRef.current = onRest;
  }, [onRest]);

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
    // The last moves of a drag, for its inertia; and the zoom the variables are set for.
    let moves: DragMove[] = [];
    let shownZoom: number | null = null;
    // Where the map was when the gesture started, to tell how far a drag has moved it.
    let startedAt = zoomIdentity;
    behaviour
      .extent(whole)
      .translateExtent(whole)
      .on("start", ({ sourceEvent }: D3ZoomEvent<SVGSVGElement, unknown>) => {
        gestureStartRef.current(svg); // the card would stay where its system was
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
          moves = recordDragMove(moves, {
            time: performance.now(),
            x: transform.x,
            y: transform.y,
            k: transform.k,
          });
          if (
            followRef.current.following &&
            crossedUnfollowDrag(startedAt, transform, placed?.unit ?? 1)
          ) {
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
      if (target.current === null) restRef.current(svg);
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
    behaviour.transform(selection, toZoomTransform(firstTransform({ width, height })));
    // A new size of the svg changes the area on the screen, not the units per pixel. jsdom has no
    // ResizeObserver.
    let settled: ReturnType<typeof setTimeout> | undefined;
    // The size before the last change, to tell whether the new one cuts the ringed system off.
    let sized: MapSize | null = null;
    const keepRinged = (size: MapSize, unit: number) => {
      const before = sized;
      sized = { width: size.width, height: size.height };
      const system = ringedRef.current;
      if (before === null || system === undefined) return;
      // Where the map is, or is gliding to.
      const transform = glideFrom(svg, target);
      const [x, y] = transform.apply([system.x, system.y]);
      const mapBox = { width, height };
      const by = panToKeep(
        { x, y },
        screenArea(mapBox, before, unit),
        screenArea(mapBox, size, unit),
      );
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
              restRef.current(svg);
            }, RESIZE_SETTLE_MS);
          });
    resize?.observe(svg);
    return () => {
      selection.on(".zoom", null).on(".glide", null);
      behaviour.on("start", null).on("zoom", null).on("end", null).on("end.target", null);
      // A glide still running would write to the svg after the map is gone.
      selection.interrupt();
      target.current = null;
      held.current = false;
      draggedAway.current = false;
      waitingMove.current = null;
      frame.removeEventListener("wheel", forwardWheel);
      resize?.disconnect();
      clearTimeout(settled);
    };
  }, [behaviour, width, height, rememberView, userZoomed, frameRef, svgRef, layerRef]);

  // Back to where the map was left. After the effect above, which sets the zoom up.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (svg === null || leftAt === null) return;
    behaviour.transform(select(svg), toZoomTransform(leftAt));
  }, [behaviour, leftAt, svgRef]);

  // Centres the system at CLOSE_ZOOM, so its name shows. The zoom's `end` places the names.
  useEffect(() => {
    const svg = svgRef.current;
    if (svg === null || centreOn === null || centreTarget === undefined) return;
    const centred = toZoomTransform(centreTransform({ width, height }, centreTarget, CLOSE_ZOOM));
    // Near the edge of the box the system is centred as far as the extent allows, or the next
    // gesture would snap back.
    zoomTo(behaviour, svg, target, constrained(behaviour, svg, centred));
  }, [centreOn, centreTarget, behaviour, width, height, svgRef]);

  // Follows the character: runs when it is first located, when its system changes and when
  // following is switched on, never otherwise. The zoom stays, unless it is too far out to see
  // the names around.
  const followedId = following ? followTargetId : null;
  useEffect(() => {
    const svg = svgRef.current;
    if (svg === null || followedId === null || followTarget === undefined) return;
    const move = () => {
      const k = followZoom(glideFrom(svg, target).k, opening.current);
      // A map that opens on the character does so at its own zoom, not at the one it was left at,
      // but never over a zoom the user has chosen since.
      opening.current = "done";
      const centred = toZoomTransform(centreTransform({ width, height }, followTarget, k));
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
  }, [followedId, followTarget, behaviour, width, height, svgRef]);

  const viewAt = useCallback(
    (svg: SVGSVGElement): MapView =>
      viewOf(svg, zoomTransform(svg), { width, height }, unitRef.current),
    [width, height],
  );

  // Takes the fit of the map's size now as the scale's base, keeping the picture as it is (the
  // same transform, scaled around the middle of the box).
  const refit = useCallback(
    (svg: SVGSVGElement) => {
      const before = unitRef.current;
      if (before === null) return;
      const size = svg.getBoundingClientRect();
      if (size.width === 0 || size.height === 0) return;
      const unit = fitUnit({ width, height }, size);
      if (unit === before) return;
      const next = refitTransform(zoomTransform(svg), { width, height }, before, unit);
      unitRef.current = unit;
      frameMap(behaviour, svg, { width, height }, unit);
      behaviour.transform(select(svg), toZoomTransform(next));
    },
    [behaviour, width, height],
  );

  // `CLOSE_ZOOM`, where the system names show, in the map's size now: around the ringed system, or
  // else the followed character, or else the middle of the view.
  const resetZoom = useCallback(() => {
    const svg = svgRef.current;
    if (svg === null) return;
    userZoomed();
    refit(svg);
    const system = ringedRef.current ?? (following ? followTarget : undefined);
    const [x, y] =
      system !== undefined
        ? [system.x, system.y]
        : glideFrom(svg, target).invert([width / 2, height / 2]);
    const next = toZoomTransform(centreTransform({ width, height }, { x, y }, CLOSE_ZOOM));
    zoomTo(behaviour, svg, target, constrained(behaviour, svg, next));
  }, [behaviour, following, followTarget, width, height, refit, userZoomed, svgRef]);

  // The whole universe in the map's size now.
  const showAll = useCallback(() => {
    const svg = svgRef.current;
    if (svg === null) return;
    userZoomed();
    refit(svg);
    zoomTo(behaviour, svg, target, zoomIdentity);
  }, [behaviour, refit, userZoomed, svgRef]);

  const zoomByButton = useCallback(
    (factor: number) => {
      userZoomed();
      if (svgRef.current !== null) zoomBy(behaviour, svgRef.current, target, factor);
    },
    [behaviour, userZoomed, svgRef],
  );

  return { view, viewAt, zoomByButton, resetZoom, showAll };
}
