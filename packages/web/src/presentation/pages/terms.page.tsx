import { useState } from "react";
import { useTranslation } from "react-i18next";
import copy from "../../locales/en/terms.json";
import { Button } from "../atoms/button.component";
import { Heading } from "../atoms/heading.component";
import { HomeLink } from "../atoms/home-link.component";
import { Text } from "../atoms/text.component";
import { TermsDialog } from "../organisms/terms-dialog.component";
import { AppShellTemplate } from "../templates/app-shell.template";

interface TermsPageProps {
  /** Both resolve to whether the server did it; the page is replaced when it did. */
  readonly onAccept: () => Promise<boolean>;
  readonly onLogOut: () => Promise<boolean>;
}

/**
 * Shown to a logged-in pilot in place of the map until the current terms are accepted: a dialog
 * that cannot be closed, over an empty page that asks the server for nothing.
 */
export function TermsPage({ onAccept, onLogOut }: TermsPageProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<"accept" | "logOut" | null>(null);
  const [failed, setFailed] = useState<"accept" | "logOut" | null>(null);
  const run = async (kind: "accept" | "logOut", action: () => Promise<boolean>) => {
    if (busy !== null) return;
    setBusy(kind);
    setFailed(null);
    const ok = await action();
    setBusy(null);
    if (!ok) setFailed(kind);
  };

  return (
    <AppShellTemplate
      header={
        <Heading as="h1" size="title" tabIndex={-1}>
          <HomeLink>{t("app.title")}</HomeLink>
        </Heading>
      }
    >
      <TermsDialog
        intro={copy.consent.intro}
        actions={
          <>
            {failed !== null && (
              <Text role="alert" tone="danger">
                {failed === "accept" ? copy.consent.failed : t("auth.logoutFailed")}
              </Text>
            )}
            {/* Not `disabled`, which would drop the keyboard focus to the page. */}
            <Button aria-disabled={busy !== null} onClick={() => void run("logOut", onLogOut)}>
              {t("auth.logOut")}
            </Button>
            <Button
              variant="primary"
              aria-disabled={busy !== null}
              onClick={() => void run("accept", onAccept)}
            >
              {busy === "accept" ? copy.consent.accepting : copy.consent.accept}
            </Button>
          </>
        }
      />
    </AppShellTemplate>
  );
}
