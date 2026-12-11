import type { UniverseSystem } from "@yomawari/shared/universe";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { SecurityBadge } from "../atoms/security-badge.component";
import styles from "./system-panel.module.scss";

interface SystemPanelProps {
  /** The system selected on the map; null for none. */
  system: Pick<UniverseSystem, "name" | "securityStatus" | "securityBand"> | null;
}

/** What is known about the system selected on the map: for now its name and security status. */
export function SystemPanel({ system }: SystemPanelProps) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        {t("system.heading")}
      </h2>
      {system === null ? (
        <p className={styles.hint}>{t("system.none")}</p>
      ) : (
        <>
          <p className={styles.name}>{system.name}</p>
          <dl className={styles.facts}>
            <dt>{t("system.security")}</dt>
            <dd>
              <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />
            </dd>
          </dl>
        </>
      )}
    </section>
  );
}
