import { act, fireEvent, render } from "@testing-library/react";
import { createElement, createRef, useCallback, useLayoutEffect, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZOOM_STEP } from "../../domain/map-input.service";
import { useUniverseZoom } from "./use-universe-zoom.hook";

// d3-timer, which runs the glides, keeps the window.requestAnimationFrame it finds when it loads.
// Making frames with setTimeout before that lets tests drive them cleanly.
vi.hoisted(() => {
  window.requestAnimationFrame = (frame) =>
    window.setTimeout(() => {
      frame(performance.now());
    }, 16);
});

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

function mouse(target: EventTarget, type: string, clientX: number, clientY = 500) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  Object.defineProperty(event, "view", { value: window });
  act(() => {
    target.dispatchEvent(event);
  });
}

function transformOf(layer: Element) {
  const match = /translate\(([-\d.]+),([-\d.]+)\) scale\(([\d.]+)\)/.exec(
    layer.getAttribute("transform") ?? "",
  );
  if (!match) throw new Error(`unexpected transform: ${layer.getAttribute("transform") ?? ""}`);
  return { x: Number(match[1]), y: Number(match[2]), k: Number(match[3]) };
}

interface HarnessProps {
  box?: { width: number; height: number };
  persistView?: boolean;
  following?: boolean;
  followTargetId?: number | null;
  followTarget?: { x: number; y: number };
  isPrivateFollow?: boolean;
  onFollowingChange?: (following: boolean) => void;
  centreOn?: { id: number } | null;
  centreTarget?: { x: number; y: number };
  ringed?: { x: number; y: number };
  onGestureStart?: (svg: SVGSVGElement) => void;
  onRest?: (svg: SVGSVGElement) => void;
  controlsRef?: ReturnType<typeof createRef<ReturnType<typeof useUniverseZoom>>>;
}

function Harness({
  box = { width: 1000, height: 1000 },
  persistView = false,
  following = false,
  followTargetId = null,
  followTarget,
  isPrivateFollow = false,
  onFollowingChange,
  centreOn = null,
  centreTarget,
  ringed,
  onGestureStart = () => {},
  onRest = () => {},
  controlsRef,
}: HarnessProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const layerRef = useRef<SVGGElement>(null);
  const setFrame = useCallback((node: HTMLDivElement | null) => {
    frameRef.current = node;
  }, []);
  const setSvg = useCallback((node: SVGSVGElement | null) => {
    svgRef.current = node;
  }, []);
  const setLayer = useCallback((node: SVGGElement | null) => {
    layerRef.current = node;
  }, []);
  const controls = useUniverseZoom({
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
  });
  useLayoutEffect(() => {
    if (controlsRef) controlsRef.current = controls;
  });
  return createElement(
    "div",
    { ref: setFrame, "data-testid": "frame" },
    createElement("button", { type: "button" }, "overlay"),
    createElement(
      "svg",
      { ref: setSvg, "data-testid": "svg" },
      createElement("g", { ref: setLayer, "data-testid": "layer" }),
    ),
  );
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useUniverseZoom", () => {
  it("clamps zoom buttons to min/max bounds and centres near-edge systems within bounds", () => {
    const controlsRef = createRef<ReturnType<typeof useUniverseZoom>>();
    const { getByTestId, rerender } = render(createElement(Harness, { controlsRef }));
    const layer = getByTestId("layer");

    act(() => {
      for (let i = 0; i < 6; i++) controlsRef.current?.zoomByButton(1 / ZOOM_STEP);
    });
    expect(transformOf(layer)).toEqual({ x: 0, y: 0, k: 1 });

    act(() => {
      for (let i = 0; i < 15; i++) controlsRef.current?.zoomByButton(ZOOM_STEP);
    });
    expect(transformOf(layer).k).toBe(54);

    rerender(
      createElement(Harness, {
        controlsRef,
        centreOn: { id: 1 },
        centreTarget: { x: 100, y: 10 },
      }),
    );
    expect(transformOf(layer)).toEqual({ x: -1900, y: 0, k: 24 });
  });

  it("handles repeated input during inertia without losing the live position", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("no-preference"),
    }));
    const controlsRef = createRef<ReturnType<typeof useUniverseZoom>>();
    const { container, getByTestId } = render(createElement(Harness, { controlsRef }));
    const svg = container.querySelector<SVGSVGElement>("svg");
    if (svg === null) throw new Error("no svg");
    const layer = getByTestId("layer");

    act(() => {
      controlsRef.current?.zoomByButton(ZOOM_STEP);
      controlsRef.current?.zoomByButton(ZOOM_STEP);
    });
    await wait(300);
    // Start a fast drag release so inertia begins.
    mouse(svg, "mousedown", 500);
    for (let i = 1; i <= 5; i++) {
      await wait(10);
      mouse(window, "mousemove", 500 + 25 * i);
    }
    mouse(window, "mouseup", 625);

    const releasedX = transformOf(layer).x;
    await wait(50);
    const midX = transformOf(layer).x;
    expect(midX).toBeGreaterThan(releasedX);

    // Zooming during inertia starts from the current mid-coast position, not the coast target.
    act(() => {
      controlsRef.current?.zoomByButton(ZOOM_STEP);
    });
    await wait(350);
    const after = transformOf(layer);
    expect(after.k).toBeCloseTo(2.25 * 1.5 ** 3, 4);
    expect(after.x).toBeCloseTo(1.5 * midX - 250, 3);
  });

  it("cleans up wheel listeners, ResizeObserver, pending timers, and glides on unmount and re-mount", async () => {
    const disconnect = vi.fn();
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          callbacks.push(callback);
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("no-preference"),
    }));
    const onGestureStart = vi.fn();
    const onRest = vi.fn();
    const controlsRef = createRef<ReturnType<typeof useUniverseZoom>>();

    const first = render(createElement(Harness, { controlsRef, onGestureStart, onRest }));
    const firstFrame = first.getByTestId("frame");
    const firstSvg = first.container.querySelector<SVGSVGElement>("svg");
    if (firstSvg === null) throw new Error("no svg");
    const firstLayer = first.getByTestId("layer");
    firstSvg.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;

    // Trigger both a resize settle timer and an active glide before unmount.
    act(() => {
      for (const callback of callbacks) callback([], {} as ResizeObserver);
    });
    act(() => {
      controlsRef.current?.zoomByButton(ZOOM_STEP);
    });
    await wait(40);
    const scaleAtUnmount = transformOf(firstLayer).k;
    onGestureStart.mockClear();
    onRest.mockClear();

    first.unmount();

    expect(disconnect).toHaveBeenCalledTimes(1);
    // Removed frame listener must not forward wheel events to the detached svg.
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    act(() => {
      firstFrame.dispatchEvent(wheel);
    });
    expect(wheel.defaultPrevented).toBe(false);
    // Neither the interrupted glide nor the cleared resize timer should fire after unmount.
    await wait(300);
    expect(transformOf(firstLayer).k).toBe(scaleAtUnmount);
    expect(onGestureStart).not.toHaveBeenCalled();
    expect(onRest).not.toHaveBeenCalled();

    // Re-mounting installs a single fresh set of listeners.
    const second = render(createElement(Harness, { controlsRef, onGestureStart, onRest }));
    // Clear the initial mount transform's start/end callbacks before testing the wheel listener.
    onGestureStart.mockClear();
    onRest.mockClear();
    const secondOverlay = second.getByText("overlay");
    fireEvent.wheel(secondOverlay, { deltaY: -100, cancelable: true });
    await wait(300);
    expect(onGestureStart).toHaveBeenCalledTimes(1);
    expect(onRest).toHaveBeenCalledTimes(1);
    second.unmount();
    expect(disconnect).toHaveBeenCalledTimes(2);
  });

  it("clears a pending follow move when unmounted while the pointer is held down", () => {
    const { getByTestId, rerender, unmount } = render(
      createElement(Harness, {
        following: true,
        followTargetId: 1,
        followTarget: { x: 300, y: 400 },
      }),
    );
    const svg = getByTestId("svg");
    const layer = getByTestId("layer");
    const before = layer.getAttribute("transform");

    mouse(svg, "mousedown", 500);
    rerender(
      createElement(Harness, {
        following: true,
        followTargetId: 2,
        followTarget: { x: 600, y: 700 },
      }),
    );
    expect(layer.getAttribute("transform")).toBe(before);

    unmount();
    mouse(window, "mouseup", 500);
    expect(layer.getAttribute("transform")).toBe(before);
  });
});
