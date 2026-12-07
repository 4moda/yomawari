import { Minus, Plus, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "./zoom-controls.module.scss";

interface ZoomControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
}

/**
 * Zoom in, zoom out and reset buttons, for the keyboard and for those without a wheel. Icons from
 * Lucide; the label is the accessible name and, as the title, the tooltip.
 */
export function ZoomControls({ onZoomIn, onZoomOut, onReset }: ZoomControlsProps) {
  const { t } = useTranslation();
  const buttons = [
    { label: t("zoom.in"), Icon: Plus, onClick: onZoomIn },
    { label: t("zoom.out"), Icon: Minus, onClick: onZoomOut },
    { label: t("zoom.reset"), Icon: RotateCcw, onClick: onReset },
  ];

  return (
    <div className={styles.controls} role="group" aria-label={t("zoom.label")}>
      {buttons.map(({ label, Icon, onClick }) => (
        <button
          key={label}
          type="button"
          className={styles.button}
          aria-label={label}
          title={label}
          onClick={onClick}
        >
          <Icon size={18} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
