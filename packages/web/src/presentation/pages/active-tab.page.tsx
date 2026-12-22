import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useActiveTab } from "../hooks/use-active-tab.hook";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./active-tab.module.scss";

/**
 * Runs the app in one tab of the browser. An older tab stops everything (the connection, the log
 * reading and the alerts) until it is reloaded.
 */
export function ActiveTabPage({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation();
  if (useActiveTab()) return children;
  return (
    <AppShellTemplate header={<h1 className={styles.title}>{t("app.title")}</h1>}>
      <p role="status">{t("app.otherTab")}</p>
    </AppShellTemplate>
  );
}
