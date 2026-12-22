import { act, fireEvent, renderHook } from "@testing-library/react";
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

interface MountProps {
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
}

const mountedFrames: HTMLElement[] = [];

function mountZoom(initialProps: MountProps = {}) {
  const frame = document.createElement("div");
  const overlay = document.createElement("button");
  overlay.type = "button";
  overlay.textContent = "overlay";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
  frame.append(overlay, svg);
  svg.append(layer);
  document.body.append(frame);
  mountedFrames.push(frame);

  const frameRef = { current: frame };
  const svgRef = { current: svg };
  const layerRef = { current: layer };
  const noop = () => {};
  const hook = renderHook(
    (props: MountProps) =>
      useUniverseZoom({
        frameRef,
        svgRef,
        layerRef,
        box: props.box ?? { width: 1000, height: 1000 },
        persistView: props.persistView ?? false,
        following: props.following ?? false,
        followTargetId: props.followTargetId ?? null,
        followTarget: props.followTarget,
        isPrivateFollow: props.isPrivateFollow ?? false,
        onFollowingChange: props.onFollowingChange,
        centreOn: props.centreOn ?? null,
        centreTarget: props.centreTarget,
        ringed: props.ringed,
        onGestureStart: props.onGestureStart ?? noop,
        onRest: props.onRest ?? noop,
      }),
    { initialProps },
  );

  return {
    frame,
    overlay,
    svg,
    layer,
    result: hook.result,
    rerender: hook.rerender,
    unmount: () => {
      hook.unmount();
      frame.remove();
    },
  };
}

afterEach(() => {
  for (const frame of mountedFrames.splice(0)) frame.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("useUniverseZoom", () => {
  it("clamps zoom buttons to min/max bounds and centres near-edge systems within bounds", () => {
    const { layer, result, rerender } = mountZoom();

    act(() => {
      for (let i = 0; i < 6; i++) result.current.zoomByButton(1 / ZOOM_STEP);
    });
    expect(transformOf(layer)).toEqual({ x: 0, y: 0, k: 1 });

    act(() => {
      for (let i = 0; i < 15; i++) result.current.zoomByButton(ZOOM_STEP);
    });
    expect(transformOf(layer).k).toBe(54);

    rerender({ centreOn: { id: 1 }, centreTarget: { x: 100, y: 10 } });
    expect(transformOf(layer)).toEqual({ x: -1900, y: 0, k: 24 });
  });

  it("handles repeated input during inertia without losing the live position", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("no-preference"),
    }));
    const { svg, layer, result } = mountZoom();

    act(() => {
      result.current.zoomByButton(ZOOM_STEP);
      result.current.zoomByButton(ZOOM_STEP);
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

    // Read mid-coast position and trigger zoom inside the same act() so the rAF timer cannot advance between them.
    let midX = 0;
    act(() => {
      midX = transformOf(layer).x;
      expect(midX).toBeGreaterThan(releasedX);
      result.current.zoomByButton(ZOOM_STEP);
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

    const first = mountZoom({ onGestureStart, onRest });
    first.svg.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;

    // Trigger both a resize settle timer and an active glide before unmount.
    act(() => {
      for (const callback of callbacks) callback([], {} as ResizeObserver);
    });
    act(() => {
      first.result.current.zoomByButton(ZOOM_STEP);
    });
    await wait(40);
    const scaleAtUnmount = transformOf(first.layer).k;
    onGestureStart.mockClear();
    onRest.mockClear();

    first.unmount();

    expect(disconnect).toHaveBeenCalledTimes(1);
    // Removed frame listener must not forward wheel events to the detached svg.
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    act(() => {
      first.frame.dispatchEvent(wheel);
    });
    expect(wheel.defaultPrevented).toBe(false);
    // Neither the interrupted glide nor the cleared resize timer should fire after unmount.
    await wait(300);
    expect(transformOf(first.layer).k).toBe(scaleAtUnmount);
    expect(onGestureStart).not.toHaveBeenCalled();
    expect(onRest).not.toHaveBeenCalled();

    // Re-mounting installs a single fresh set of listeners.
    const second = mountZoom({ onGestureStart, onRest });
    // Clear the initial mount transform's start/end callbacks before testing the wheel listener.
    onGestureStart.mockClear();
    onRest.mockClear();
    fireEvent.wheel(second.overlay, { deltaY: -100, cancelable: true });
    await wait(300);
    expect(onGestureStart).toHaveBeenCalledTimes(1);
    expect(onRest).toHaveBeenCalledTimes(1);
    second.unmount();
    expect(disconnect).toHaveBeenCalledTimes(2);
  });

  it("clears a pending follow move when unmounted while the pointer is held down", () => {
    const { svg, layer, rerender, unmount } = mountZoom({
      following: true,
      followTargetId: 1,
      followTarget: { x: 300, y: 400 },
    });
    const before = layer.getAttribute("transform");

    mouse(svg, "mousedown", 500);
    rerender({
      following: true,
      followTargetId: 2,
      followTarget: { x: 600, y: 700 },
    });
    expect(layer.getAttribute("transform")).toBe(before);

    unmount();
    mouse(window, "mouseup", 500);
    expect(layer.getAttribute("transform")).toBe(before);
  });
});
