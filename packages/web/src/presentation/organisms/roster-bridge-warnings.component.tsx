import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { RosterBridgeWarning } from "../../domain/roster-ansiblex.service";
import styles from "./roster-bridge-warnings.module.scss";

export interface PlacedBridgeWarning {
  readonly bridge: RosterBridgeWarning;
  readonly fromName: string;
  readonly toName: string;
  readonly x: number;
  readonly y: number;
}

interface WarningInteraction {
  readonly warnings: readonly PlacedBridgeWarning[];
  readonly show: (warning: PlacedBridgeWarning) => void;
  readonly hide: () => void;
  readonly toggle: (warning: PlacedBridgeWarning) => void;
}

/** The picture's hit targets, with separate accessible controls outside the SVG. */
export function RosterBridgeWarningGlyphs({ warnings, show, hide, toggle }: WarningInteraction) {
  return warnings.map((warning) => (
    <g
      key={`${String(warning.bridge.from)}:${String(warning.bridge.to)}`}
      transform={`translate(${String(warning.x)} ${String(warning.y)})`}
      aria-hidden="true"
    >
      <g
        className={styles.glyph}
        data-testid="roster-bridge-warning"
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") show(warning);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") hide();
        }}
        onClick={(event) => {
          event.stopPropagation();
          toggle(warning);
        }}
      >
        <circle r="11" fill="transparent" />
        <path d="M0 -8 8 7H-8Z" />
        <path className={styles.exclamation} d="M0 -3v5m0 2v1" />
      </g>
    </g>
  ));
}

export function RosterBridgeWarningAccess({
  warnings,
  show,
  hide,
  toggle,
  opened,
  close,
}: WarningInteraction & {
  readonly opened: PlacedBridgeWarning | undefined;
  readonly close: () => void;
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  return (
    <>
      {warnings.length > 0 && (
        <ul className={styles["visually-hidden"]} aria-label={t("universe.bridgeWarnings")}>
          {warnings.map((warning) => (
            <li key={`${String(warning.bridge.from)}:${String(warning.bridge.to)}`}>
              <button
                type="button"
                aria-expanded={opened === warning}
                aria-describedby={opened === warning ? reasonId : undefined}
                onFocus={() => {
                  show(warning);
                }}
                onBlur={hide}
                onClick={() => {
                  toggle(warning);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") close();
                }}
              >
                {t("universe.bridgeWarning", { from: warning.fromName, to: warning.toName })}
              </button>
            </li>
          ))}
        </ul>
      )}
      {opened !== undefined && (
        <section className={styles.reason} id={reasonId} aria-label={t("universe.bridgeWarnings")}>
          <strong>
            {t("universe.bridgeWarning", { from: opened.fromName, to: opened.toName })}
          </strong>
          <ul>
            {opened.bridge.observations.map(({ characterId, characterName, status, atMs }) => (
              <li key={characterId}>
                {characterName ?? t("auth.unnamedCharacter", { id: characterId })}:{" "}
                {t(`universe.bridgeEvidence.${status}`)}
                {atMs !== undefined && (
                  <>
                    {" "}
                    ·{" "}
                    <time dateTime={new Date(atMs).toISOString()}>
                      {new Date(atMs).toISOString().slice(0, 16).replace("T", " ")} UTC
                    </time>
                  </>
                )}
              </li>
            ))}
          </ul>
          <small>{t("universe.bridgeEvidenceDisclaimer")}</small>
          <button type="button" onClick={close}>
            {t("universe.bridgeWarningClose")}
          </button>
        </section>
      )}
    </>
  );
}
