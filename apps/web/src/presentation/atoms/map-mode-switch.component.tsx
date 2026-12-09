import { useTranslation } from "react-i18next";
import styles from "./map-mode-switch.module.scss";

/** How system dots on the universe map are coloured. */
export type MapColorMode = "security" | "sovereignty" | "activity";

interface MapModeSwitchProps {
  mode: MapColorMode;
  onChange: (mode: MapColorMode) => void;
  /** Optional loading/failure status for the active mode (non-blocking). */
  status?: "idle" | "loading" | "ok" | "failed";
}

const MODES = [
  { value: "security", labelKey: "mapMode.security" },
  { value: "sovereignty", labelKey: "mapMode.sovereignty" },
  { value: "activity", labelKey: "mapMode.activity" },
] as const;

/**
 * Switches how system dots on the universe map are coloured: by security band, sovereignty
 * standing relation, or recent activity. Laid over the top-left corner of the map, mirroring
 * ZoomControls.
 */
export function MapModeSwitch({ mode, onChange, status }: MapModeSwitchProps) {
  const { t } = useTranslation();

  const loadingText =
    mode === "sovereignty"
      ? t("mapMode.loadingSovereignty")
      : mode === "activity"
        ? t("mapMode.loadingActivity")
        : null;
  const failedText =
    mode === "sovereignty"
      ? t("mapMode.failedSovereignty")
      : mode === "activity"
        ? t("mapMode.failedActivity")
        : null;

  return (
    <div className={styles.overlay}>
      <div className={styles.controls} role="group" aria-label={t("mapMode.label")}>
        {MODES.map(({ value, labelKey }) => {
          const active = mode === value;
          return (
            <button
              key={value}
              type="button"
              className={`${styles.button ?? ""} ${active ? (styles.active ?? "") : ""}`}
              aria-pressed={active}
              onClick={() => {
                if (!active) onChange(value);
              }}
            >
              {t(labelKey)}
            </button>
          );
        })}
      </div>
      {status === "loading" && loadingText !== null && (
        <p className={styles.status} role="status">
          {loadingText}
        </p>
      )}
      {status === "failed" && failedText !== null && (
        <p className={`${styles.status ?? ""} ${styles.failed ?? ""}`} role="alert">
          {failedText}
        </p>
      )}
    </div>
  );
}
