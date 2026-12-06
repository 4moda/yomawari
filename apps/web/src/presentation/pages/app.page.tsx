import { useTranslation } from "react-i18next";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./app.module.scss";

/** Top page. Only the app name and what the app is for, for now. */
export function AppPage() {
  const { t } = useTranslation();

  return (
    <AppShellTemplate header={<h1 className={styles.title}>{t("app.title")}</h1>}>
      <p className={styles.tagline}>{t("app.tagline")}</p>
    </AppShellTemplate>
  );
}
