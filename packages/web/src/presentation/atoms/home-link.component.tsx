import { House } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import styles from "./home-link.module.scss";

export function HomeLink({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation();
  if (import.meta.env.MODE === "desktop") {
    return <span className={styles.home}>{children}</span>;
  }
  return (
    <a
      className={`${styles.home ?? ""} ${styles.link ?? ""}`}
      href="/#home"
      title={t("app.home")}
      aria-label={t("app.home")}
    >
      {children}
      <House size={16} aria-hidden="true" />
    </a>
  );
}
