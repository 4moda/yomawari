import { useTranslation } from "react-i18next";
import { SegmentedSwitch } from "./segmented-switch.component";
import styles from "./map-mode-switch.module.scss";

/** How system dots and overlays on the universe map are coloured. */
export type MapColorMode = "security" | "sovereignty" | "activity" | "threats";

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
  { value: "threats", labelKey: "mapMode.threats" },
] as const;

const LOADING_KEYS = {
  sovereignty: "mapMode.loadingSovereignty",
  activity: "mapMode.loadingActivity",
  threats: "mapMode.loadingThreats",
} as const;

const FAILED_KEYS = {
  sovereignty: "mapMode.failedSovereignty",
  activity: "mapMode.failedActivity",
  threats: "mapMode.failedThreats",
} as const;

/**
 * Switches how the universe map is coloured: by security band, sovereignty standing relation,
 * recent activity, or active threat gangs. Laid over the top-left corner of the map, mirroring
 * ZoomControls.
 */
export function MapModeSwitch({ mode, onChange, status }: MapModeSwitchProps) {
  const { t } = useTranslation();

  const loadingText = mode === "security" ? null : t(LOADING_KEYS[mode]);
  const failedText = mode === "security" ? null : t(FAILED_KEYS[mode]);

  return (
    <div className={styles.overlay}>
      <SegmentedSwitch
        label={t("mapMode.label")}
        options={MODES.map(({ value, labelKey }) => ({ value, text: t(labelKey) }))}
        value={mode}
        onChange={onChange}
      />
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
