import { useTranslation } from "react-i18next";
import styles from "./map-mode-switch.module.scss";

/** How system dots on the universe map are coloured. */
export type MapColorMode = "security" | "sovereignty";

interface MapModeSwitchProps {
  mode: MapColorMode;
  onChange: (mode: MapColorMode) => void;
  /** Optional loading/failure status for the active mode (non-blocking). */
  status?: "idle" | "loading" | "ok" | "failed";
}

const MODES = [
  { value: "security", labelKey: "mapMode.security" },
  { value: "sovereignty", labelKey: "mapMode.sovereignty" },
] as const;

/**
 * Switches how system dots on the universe map are coloured: by security band or by sovereignty
 * standing relation. Laid over the top-left corner of the map, mirroring ZoomControls.
 */
export function MapModeSwitch({ mode, onChange, status }: MapModeSwitchProps) {
  const { t } = useTranslation();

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
      {status === "loading" && (
        <p className={styles.status} role="status">
          {t("mapMode.loading")}
        </p>
      )}
      {status === "failed" && (
        <p className={`${styles.status ?? ""} ${styles.failed ?? ""}`} role="alert">
          {t("mapMode.failed")}
        </p>
      )}
    </div>
  );
}
