import type { SecurityBand } from "@yomawari/shared/map";
import { useTranslation } from "react-i18next";
import styles from "./security-badge.module.scss";

/**
 * The security status as the game shows it, rounded to 0.1 (docs/domain/contexts.md): a value
 * just above 0 (0 < s < 0.05) shows as 0.1, so it never looks like null-sec, and -0.0 is 0.0.
 * Halves round up (0.45 is 0.5), matching the high-sec band.
 */
export function displaySecurity(securityStatus: number): number {
  if (securityStatus > 0 && securityStatus < 0.05) return 0.1;
  const rounded = Math.round(securityStatus * 10) / 10;
  return rounded === 0 ? 0 : rounded; // turns -0 into 0
}

interface SecurityBadgeProps {
  securityStatus: number;
  band: SecurityBand;
}

/** The rounded security status in the colour of its band. */
export function SecurityBadge({ securityStatus, band }: SecurityBadgeProps) {
  const { i18n } = useTranslation();
  const text = new Intl.NumberFormat(i18n.language, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(displaySecurity(securityStatus));

  return <span className={`${styles.badge ?? ""} ${styles[band] ?? ""}`}>{text}</span>;
}
