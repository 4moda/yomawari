import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Heading } from "../atoms/heading.component";
import { Text } from "../atoms/text.component";
import { useActiveTab } from "../hooks/use-active-tab.hook";
import { AppShellTemplate } from "../templates/app-shell.template";

/**
 * Runs the app in one tab of the browser. An older tab stops everything (the connection, the log
 * reading and the alerts) until it is reloaded.
 */
export function ActiveTabPage({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation();
  if (useActiveTab()) return children;
  return (
    <AppShellTemplate
      header={
        <Heading as="h1" size="title">
          {t("app.title")}
        </Heading>
      }
    >
      <Text role="status">{t("app.otherTab")}</Text>
    </AppShellTemplate>
  );
}
