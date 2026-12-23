import { TriangleAlert } from "lucide-react";
import styles from "./warning-badge.module.scss";

/**
 * A warning mark on the corner of the icon behind which something can be put right. Only for the
 * eye: the icon's own label has to say what is wrong. The element around both sets `position`.
 */
export function WarningBadge() {
  return <TriangleAlert className={styles.badge} size={16} aria-hidden="true" />;
}
