import type { ShipClass } from "../../domain/ship-class.service";

// Placeholder shapes, centred on (0, 0) in a 10 x 10 box. Official class icons replace them here.
const SHAPES: Record<ShipClass, string> = {
  small: "M0-5 5 4H-5Z",
  medium: "M0-5 5 0 0 5-5 0Z",
  large: "M-4-4H4V4H-4Z",
  other: "M-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0Z",
};

/** The shape of a ship class for use inside an svg; the colour is the parent's `fill`. */
export function ShipClassShape({ shipClass }: { shipClass: ShipClass }) {
  return <path d={SHAPES[shipClass]} data-ship-class={shipClass} />;
}
