import { useTranslation } from "react-i18next";
import styles from "./zoom-controls.module.scss";

interface ZoomControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
}

/** Zoom in, zoom out and reset buttons, for the keyboard and for those without a wheel. */
export function ZoomControls({ onZoomIn, onZoomOut, onReset }: ZoomControlsProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.controls} role="group" aria-label={t("zoom.label")}>
      <button type="button" className={styles.button} aria-label={t("zoom.in")} onClick={onZoomIn}>
        +
      </button>
      <button
        type="button"
        className={styles.button}
        aria-label={t("zoom.out")}
        onClick={onZoomOut}
      >
        −
      </button>
      <button type="button" className={styles.button} onClick={onReset}>
        {t("zoom.reset")}
      </button>
    </div>
  );
}
