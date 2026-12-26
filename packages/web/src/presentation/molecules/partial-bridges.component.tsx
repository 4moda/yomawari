import { useTranslation } from "react-i18next";
import type { PartialJumpBridge } from "../../domain/shared-jump-bridges.service";
import { bridgeShape } from "../../domain/universe-paths.service";
import styles from "./partial-bridges.module.scss";

interface Place {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

interface PartialBridgesProps {
  /** A link with an end that is not in `systems` is left out. */
  readonly bridges: readonly PartialJumpBridge[];
  readonly systems: ReadonlyMap<number, Place>;
}

/** What the picture shows by its line and "2/3", in words: who can use the link. */
function usePlaced({ bridges, systems }: PartialBridgesProps) {
  const { t, i18n } = useTranslation();
  const list = new Intl.ListFormat(i18n.language, { type: "conjunction" });
  return bridges.flatMap(({ from, to, usable, unusable, unknown }) => {
    const a = systems.get(from);
    const b = systems.get(to);
    if (a === undefined || b === undefined) return [];
    const text = [
      t("ansiblex.link", { from: a.name, to: b.name }),
      t("ansiblex.usable", { names: list.format(usable) }),
      unusable.length > 0 && t("ansiblex.unusable", { names: list.format(unusable) }),
      unknown.length > 0 && t("ansiblex.unknown", { names: list.format(unknown) }),
    ].filter((line) => line !== false);
    return [
      {
        key: `${String(from)}-${String(to)}`,
        ...bridgeShape(a, b),
        count: `${String(usable.length)}/${String(usable.length + unusable.length + unknown.length)}`,
        text,
      },
    ];
  });
}

/**
 * The Ansiblex that only some of the characters are known to be able to use, for inside the map's
 * `<svg>`: dotted, with "2/3" at the middle (`labelled`), and who they are under the mouse.
 */
export function PartialBridges({
  labelled,
  ...props
}: PartialBridgesProps & { readonly labelled: boolean }) {
  return (
    <g data-map-layer="ansiblex-partial" aria-hidden="true">
      {usePlaced(props).map(({ key, d, middle, count, text }) => (
        <g key={key}>
          <title>{text.join("\n")}</title>
          <path className={styles.line} d={d} />
          <path className={styles.reach} d={d} />
          {labelled && (
            <g transform={`translate(${String(middle.x)} ${String(middle.y)})`}>
              <text className={styles.count} dy="0.35em">
                {count}
              </text>
            </g>
          )}
        </g>
      ))}
    </g>
  );
}

/** The same as text, for beside the map, which is one picture. */
export function PartialBridgeList(props: PartialBridgesProps) {
  const { t } = useTranslation();
  const placed = usePlaced(props);
  return (
    placed.length > 0 && (
      <ul aria-label={t("ansiblex.label")}>
        {placed.map(({ key, text }) => (
          <li key={key}>{text.join(" ")}</li>
        ))}
      </ul>
    )
  );
}
