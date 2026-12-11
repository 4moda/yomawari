import { LOCAL_MAX_PILOTS, type LocalAnalyzeResponse } from "@yomawari/shared/local";
import { ClipboardPaste, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocalGangAlerts } from "../molecules/local-gang-alerts.component";
import { LocalPilotTable } from "../molecules/local-pilot-table.component";
import { useLocalApi } from "../providers/local-api.provider";
import styles from "./local-panel.module.scss";

type LocalError = "clipboard" | "empty" | "badRequest" | "failed";

/**
 * Local chat pilot threat assessment, in the map page's information panel: a framed section whose
 * button reads the Local member list (pilot names, one per line) from the clipboard and shows the
 * standing relations, pilot threat classifications and an overall verdict
 * (`safe` / `caution` / `leave`). The frame fills its place whether or not there is a result.
 */
export function LocalPanel() {
  const { t } = useTranslation();
  const api = useLocalApi();
  const headingId = useId();
  const importButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LocalAnalyzeResponse | null>(null);
  const [error, setError] = useState<LocalError | null>(null);
  // Monotonic token so a stale response never overwrites a newer import or Clear.
  const requestId = useRef(0);

  const canClear = busy || result !== null || error !== null;

  const handleImport = async () => {
    if (busy) return;
    const token = ++requestId.current;
    setBusy(true);
    setError(null);
    // The old result goes at once, so it never shows with a new error, and the new one (or its
    // message) is in sight.
    setResult(null);
    if (body.current !== null) body.current.scrollTop = 0;
    const finish = (failure: LocalError | null) => {
      setBusy(false);
      setError(failure);
    };

    let text: string;
    try {
      // Throws when the permission is denied, and where there is no clipboard API (plain http).
      text = await navigator.clipboard.readText();
    } catch {
      if (requestId.current === token) finish("clipboard");
      return;
    }
    if (requestId.current !== token) return;
    if (text.trim() === "") {
      finish("empty");
      return;
    }

    let response;
    try {
      response = await api.analyze(text);
    } catch {
      response = { kind: "error", code: "internal" } as const;
    }
    if (requestId.current !== token) return;
    if (response.kind === "ok") {
      setResult(response.value);
      finish(null);
    } else {
      finish(response.code === "badRequest" ? "badRequest" : "failed");
    }
  };

  const handleClear = () => {
    requestId.current += 1;
    setBusy(false);
    setResult(null);
    setError(null);
    // The clear button is disabled now, so the focus goes to the other one.
    importButton.current?.focus();
  };

  const counts =
    result === null
      ? null
      : {
          total: result.pilots.length,
          hunters: result.pilots.filter((p) => p.classification === "hunter").length,
          prey: result.pilots.filter((p) => p.classification === "prey").length,
          unknown: result.pilots.filter((p) => p.classification === "unknown").length,
          hostile: result.pilots.filter((p) => p.relation === "hostile").length,
        };

  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <div className={styles.header}>
        <h2 id={headingId} className={styles.title}>
          {t("local.title")}
        </h2>
        {/* aria-disabled, not disabled: the button keeps the focus while it works. */}
        <button
          ref={importButton}
          type="button"
          className={styles.button}
          aria-label={t("local.actions.import")}
          title={t("local.actions.import")}
          aria-disabled={busy}
          onClick={() => {
            void handleImport();
          }}
        >
          <ClipboardPaste size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={styles.button}
          aria-label={t("local.actions.clear")}
          title={t("local.actions.clear")}
          disabled={!canClear}
          onClick={handleClear}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div ref={body} className={styles.body}>
        {busy && (
          <p role="status" className={styles.hint}>
            {t("local.actions.analyzing")}
          </p>
        )}
        {error !== null && (
          <p role="alert" className={styles.error}>
            {error === "badRequest"
              ? t("local.errors.badRequest", { max: LOCAL_MAX_PILOTS })
              : t(`local.errors.${error}`)}
          </p>
        )}
        {result === null && !busy && error === null && (
          <p className={styles.hint}>{t("local.hint")}</p>
        )}

        {result !== null && counts !== null && (
          <section className={styles.results} aria-label={t("local.verdict.regionLabel")}>
            <div
              className={`${styles.verdict ?? ""} ${styles[`verdict-${result.verdict}`] ?? ""}`}
              role="status"
            >
              <div className={styles["verdict-head"]}>
                <span className={styles["verdict-label"]}>
                  {t(`local.verdict.${result.verdict}`)}
                </span>
                <span className={styles.summary}>{t("local.verdict.summary", counts)}</span>
              </div>
              {result.reasons.length > 0 && (
                <p className={styles["verdict-reasons"]}>
                  {result.reasons.map((reason) => t(`local.verdict.reason.${reason}`)).join(" · ")}
                </p>
              )}
              {!result.personalized && (
                <p className={styles.note}>{t("local.verdict.unpersonalized")}</p>
              )}
            </div>

            <LocalGangAlerts gangs={result.gangs} />
            <LocalPilotTable pilots={result.pilots} />
          </section>
        )}
      </div>
    </section>
  );
}
