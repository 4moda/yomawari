import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../atoms/button.component";
import { Heading } from "../atoms/heading.component";
import { Text } from "../atoms/text.component";
import { useAnalytics } from "../providers/analytics.provider";
import { useAuth } from "../providers/auth-api.provider";
import { useIntelLogs } from "../providers/intel-logs.provider";
import styles from "./delete-saved-data.module.scss";

/** Everything this web app wrote: the map, the feed, the panels and the start page's choice. */
const OWN_KEY = /^(yomawari|intel-deck)\./;

function clearBrowserStorage(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (OWN_KEY.test(key)) window.localStorage.removeItem(key);
    }
  } catch {
    // A browser that refuses localStorage kept nothing.
  }
}

/** Deletes what the server and this browser keep for the pilot, after a confirmation. */
export function DeleteSavedData({ onDeleted }: { readonly onDeleted: () => void }) {
  const { t } = useTranslation();
  const { deleteSavedData } = useAuth();
  const { forgetFolder } = useIntelLogs();
  const analytics = useAnalytics();
  const [step, setStep] = useState<"idle" | "confirm" | "deleting" | "failed">("idle");

  const remove = async () => {
    if (step === "deleting") return;
    setStep("deleting");
    // The server last: its success ends the session, and with it the chance to try again.
    const ok = await forgetFolder().then(deleteSavedData, () => false);
    if (!ok) {
      setStep("failed");
      return;
    }
    clearBrowserStorage();
    analytics?.forget();
    onDeleted();
  };

  return (
    <section className={styles.section}>
      <Heading as="h3" size="group">
        {t("savedData.heading")}
      </Heading>
      <Text size="medium" tone="muted">
        {t("savedData.help")}
      </Text>
      {step === "idle" ? (
        <Button
          variant="danger"
          onClick={() => {
            setStep("confirm");
          }}
        >
          {t("savedData.delete")}
        </Button>
      ) : (
        <>
          <Text>{t("savedData.confirm")}</Text>
          <div className={styles.row}>
            {/* Takes the focus from the button it replaces; deleting needs a deliberate move. */}
            <Button
              autoFocus
              disabled={step === "deleting"}
              onClick={() => {
                setStep("idle");
              }}
            >
              {t("savedData.cancel")}
            </Button>
            <Button
              variant="danger"
              aria-disabled={step === "deleting"}
              onClick={() => void remove()}
            >
              {step === "deleting" ? t("savedData.deleting") : t("savedData.confirmDelete")}
            </Button>
          </div>
          {step === "failed" && (
            <Text role="alert" tone="danger">
              {t("savedData.failed")}
            </Text>
          )}
        </>
      )}
    </section>
  );
}
