import { useTranslation } from "react-i18next";

/** Top page. Only the app name for now. */
export function AppPage() {
  const { t } = useTranslation();

  return (
    <main>
      <h1>{t("app.title")}</h1>
    </main>
  );
}
