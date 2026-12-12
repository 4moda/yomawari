import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { characterPortraitUrl } from "../../domain/portrait-url.service";
import styles from "./pilot-marker.module.scss";

/** A character and the system it is in. The map draws one marker for each. */
export interface Pilot {
  characterId: number;
  name: string;
  systemId: number;
}

/** Portrait frame in screen pixels, and the size asked of the image server (2x for sharp screens). */
const PORTRAIT_DIAMETER = 20;
const PORTRAIT_REQUEST_SIZE = 64;
/** From the dot's upper edge to the portrait, so that it clears the selection ring (7 to 8 px). */
const PORTRAIT_GAP = 9;

interface PilotMarkerProps {
  characterId: number;
  name: string;
  /** Where the system's dot is, in the map's units. */
  x: number;
  y: number;
}

/**
 * A pilot on the map, for inside an `<svg>`: the portrait in a round frame above the system's dot
 * (and its selection ring), with the name beside it. It keeps its screen size at every zoom (the SCSS undoes the zoom).
 * The picture has a fixed size, so loading it moves nothing; if it fails, the frame shows the
 * name's first letter. The marker is decorative: the map says where the pilot is in text.
 */
export function PilotMarker({ characterId, name, x, y }: PilotMarkerProps) {
  const { t } = useTranslation();
  const clipId = `portrait-${useId().replace(/:/g, "")}`;
  const [failed, setFailed] = useState(false);
  const radius = PORTRAIT_DIAMETER / 2;
  const middle = -PORTRAIT_GAP - radius;

  return (
    <g
      className={styles.pilot}
      transform={`translate(${String(x)} ${String(y)})`}
      aria-hidden="true"
      data-testid="pilot-marker"
    >
      {/* Drawn around (0, 0), so the SCSS can undo the zoom around the point. */}
      <g>
        <clipPath id={clipId}>
          <circle cy={middle} r={radius} />
        </clipPath>
        {/* Ties the portrait to its dot, across the gap. */}
        <line className={styles.stem} y2={-PORTRAIT_GAP} />
        <circle className={styles.frame} cy={middle} r={radius} />
        {failed ? (
          <text className={styles.initial} y={middle} dy="0.35em">
            {Array.from(name)[0]?.toUpperCase()}
          </text>
        ) : (
          <image
            href={characterPortraitUrl(characterId, PORTRAIT_REQUEST_SIZE)}
            x={-radius}
            y={middle - radius}
            width={PORTRAIT_DIAMETER}
            height={PORTRAIT_DIAMETER}
            clipPath={`url(#${clipId})`}
            preserveAspectRatio="xMidYMid slice"
            onError={() => {
              setFailed(true);
            }}
          >
            <title>{t("location.portrait", { name })}</title>
          </image>
        )}
        <circle className={styles.rim} cy={middle} r={radius} />
        <text className={styles.name} x={radius + 4} y={middle} dy="0.35em">
          {name}
        </text>
      </g>
    </g>
  );
}
