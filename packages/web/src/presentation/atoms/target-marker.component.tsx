import { type Ref, useImperativeHandle, useRef, useState } from "react";
import styles from "./target-marker.module.scss";

/** A system of the map: what the marker needs of it. */
export interface TargetSystem {
  name: string;
  /** Where its dot is, in the map's units. */
  x: number;
  y: number;
}

export interface TargetMarkerHandle {
  /** The system under the mouse, or null. */
  point: (system: TargetSystem | null) => void;
}

/** A rough width of a character of the label, and the space around the name, in screen pixels. */
const CHARACTER_WIDTH = 9;
const PADDING = 14;

/**
 * For inside an `<svg>`: marks the system that a right-click would act on, with a ring and its name
 * on a plate over the usual one. `held` (the system of the open menu) wins over the pointer's.
 *
 * The pointer's system is this component's own state, set through `ref`, so that moving the mouse
 * over the map renders only this and never the whole map.
 */
export function TargetMarker({
  ref,
  held,
}: {
  ref: Ref<TargetMarkerHandle>;
  held: TargetSystem | null;
}) {
  const [pointed, setPointed] = useState<TargetSystem | null>(null);
  // Only a change reaches React: every start of a zoom or pan points at nothing.
  const last = useRef<TargetSystem | null>(null);
  useImperativeHandle(
    ref,
    () => ({
      point: (system) => {
        if (system === last.current) return;
        last.current = system;
        setPointed(system);
      },
    }),
    [],
  );
  const system = held ?? pointed;
  if (system === null) return null;
  const width = system.name.length * CHARACTER_WIDTH + PADDING;

  return (
    // Decorative: the menu is headed by the name, and the keyboard goes to the selected system.
    <g
      className={styles.target}
      transform={`translate(${String(system.x)} ${String(system.y)})`}
      aria-hidden="true"
      data-testid="target-marker"
    >
      {/* Drawn around (0, 0), so the SCSS can undo the zoom around the point. */}
      <g>
        <circle className={styles.ring} />
        <g className={styles.label}>
          <rect x={-width / 2} width={width} height={20} rx={4} />
          <text y={10} dy="0.35em">
            {system.name}
          </text>
        </g>
      </g>
    </g>
  );
}
