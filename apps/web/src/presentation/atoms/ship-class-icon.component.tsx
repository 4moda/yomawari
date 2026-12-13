import { useId } from "react";
import battlecruiser from "../../assets/ship-brackets/battlecruiser_16.png";
import battleship from "../../assets/ship-brackets/battleship_16.png";
import capsule from "../../assets/ship-brackets/capsule_16.png";
import carrier from "../../assets/ship-brackets/carrier_16.png";
import cruiser from "../../assets/ship-brackets/cruiser_16.png";
import destroyer from "../../assets/ship-brackets/destroyer_16.png";
import dreadnought from "../../assets/ship-brackets/dreadnought_16.png";
import forceauxiliary from "../../assets/ship-brackets/forceauxiliary_16.png";
import freighter from "../../assets/ship-brackets/freighter_16.png";
import frigate from "../../assets/ship-brackets/frigate_16.png";
import industrial from "../../assets/ship-brackets/industrial_16.png";
import industrialcommand from "../../assets/ship-brackets/industrialcommand_16.png";
import miningbarge from "../../assets/ship-brackets/miningbarge_16.png";
import miningdestroyer from "../../assets/ship-brackets/miningdestroyer_16.png";
import miningfrigate from "../../assets/ship-brackets/miningfrigate_16.png";
import rookie from "../../assets/ship-brackets/rookie_16.png";
import shuttle from "../../assets/ship-brackets/shuttle_16.png";
import supercarrier from "../../assets/ship-brackets/supercarrier_16.png";
import titan from "../../assets/ship-brackets/titan_16.png";
import type { ShipClass } from "../../domain/ship-class.service";

const BRACKETS: Record<Exclude<ShipClass, "unknown">, string> = {
  rookie,
  shuttle,
  capsule,
  frigate,
  destroyer,
  cruiser,
  battlecruiser,
  battleship,
  carrier,
  supercarrier,
  dreadnought,
  forceauxiliary,
  titan,
  industrial,
  industrialcommand,
  freighter,
  miningfrigate,
  miningdestroyer,
  miningbarge,
};

/** The icon of a ship class among text, in the text's colour. */
export function ShipClassIcon({ shipClass }: { shipClass: ShipClass }) {
  return (
    <svg width="16" height="16" viewBox="-8 -8 16 16" fill="currentColor" aria-hidden="true">
      <ShipClassShape shipClass={shipClass} />
    </svg>
  );
}

/**
 * The bracket icon of a ship class for use inside an svg, 16 x 16 around (0, 0); the colour is the
 * parent's `fill`. The image is a luminance mask, so its shading stays and its drop shadow does not
 * take the colour, as when the game tints it.
 */
export function ShipClassShape({ shipClass }: { shipClass: ShipClass }) {
  const mask = useId();
  if (shipClass === "unknown") {
    // Our own hollow square: a shape that claims no class.
    return <path d="M-4-4H4V4H-4ZM-3-3V3H3V-3Z" data-ship-class={shipClass} />;
  }
  return (
    <g data-ship-class={shipClass}>
      <mask id={mask}>
        <image href={BRACKETS[shipClass]} x="-8" y="-8" width="16" height="16" />
      </mask>
      <path d="M-8-8H8V8H-8Z" mask={`url(#${mask})`} />
    </g>
  );
}
