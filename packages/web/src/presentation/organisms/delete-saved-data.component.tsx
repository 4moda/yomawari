import { useState } from "react";
import { useTranslation } from "react-i18next";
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
    onDeleted();
  };

  return (
    <section className={styles.section}>
      <h3 className={styles.heading}>{t("savedData.heading")}</h3>
      <p className={styles.help}>{t("savedData.help")}</p>
      {step === "idle" ? (
        <button
          type="button"
          className={styles.button}
          onClick={() => {
            setStep("confirm");
          }}
        >
          {t("savedData.delete")}
        </button>
      ) : (
        <>
          <p className={styles.question}>{t("savedData.confirm")}</p>
          <div className={styles.row}>
            {/* Takes the focus from the button it replaces; deleting needs a deliberate move. */}
            <button
              type="button"
              autoFocus
              className={styles.button}
              disabled={step === "deleting"}
              onClick={() => {
                setStep("idle");
              }}
            >
              {t("savedData.cancel")}
            </button>
            <button
              type="button"
              className={styles.danger}
              aria-disabled={step === "deleting"}
              onClick={() => void remove()}
            >
              {step === "deleting" ? t("savedData.deleting") : t("savedData.confirmDelete")}
            </button>
          </div>
          {step === "failed" && (
            <p role="alert" className={styles.error}>
              {t("savedData.failed")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
