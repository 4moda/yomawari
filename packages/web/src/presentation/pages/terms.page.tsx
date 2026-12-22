import { useState } from "react";
import { useTranslation } from "react-i18next";
import copy from "../../locales/en/terms.json";
import { HomeLink } from "../atoms/home-link.component";
import { TermsText } from "../organisms/terms-text.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./terms.module.scss";

interface TermsPageProps {
  /** Both resolve to whether the server did it; the page is replaced when it did. */
  readonly onAccept: () => Promise<boolean>;
  readonly onLogOut: () => Promise<boolean>;
}

/** Shown to a logged-in pilot in place of the map until the current terms are accepted. */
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
        <h1 tabIndex={-1} className={styles.title}>
          <HomeLink>{t("app.title")}</HomeLink>
        </h1>
      }
    >
      <p className={styles.intro}>{copy.consent.intro}</p>
      <TermsText />
      <div className={styles.actions}>
        {/* Not `disabled`, which would drop the keyboard focus to the page. */}
        <button
          type="button"
          className={styles.accept}
          aria-disabled={busy !== null}
          onClick={() => void run("accept", onAccept)}
        >
          {busy === "accept" ? copy.consent.accepting : copy.consent.accept}
        </button>
        <button
          type="button"
          className={styles.button}
          aria-disabled={busy !== null}
          onClick={() => void run("logOut", onLogOut)}
        >
          {t("auth.logOut")}
        </button>
        {failed !== null && (
          <p role="alert" className={styles.error}>
            {failed === "accept" ? copy.consent.failed : t("auth.logoutFailed")}
          </p>
        )}
      </div>
    </AppShellTemplate>
  );
}
