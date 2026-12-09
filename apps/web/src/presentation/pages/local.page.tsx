import { LOCAL_MAX_PILOTS, type LocalAnalyzeResponse } from "@yomawari/shared/local";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { LocalGangAlerts } from "../molecules/local-gang-alerts.component";
import { LocalPilotTable } from "../molecules/local-pilot-table.component";
import { useLocalApi } from "../providers/local-api.provider";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./local.module.scss";

/**
 * Local chat paste & pilot threat assessment page (`#/local`).
 * Paste newline-separated pilot names to evaluate standing relations, pilot threat classifications,
 * and an overall safety verdict (`safe` / `caution` / `leave`).
 */
export function LocalPage() {
  const { t } = useTranslation();
  const api = useLocalApi();
  const inputId = useId();
  const helpId = useId();
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<LocalAnalyzeResponse | null>(null);
  const [error, setError] = useState<"badRequest" | "failed" | null>(null);
  // Monotonic token so a stale response never overwrites a newer submit or Clear.
  const requestId = useRef(0);

  const canAnalyze = !submitting && text.trim() !== "";
  const canClear = !submitting && (text !== "" || result !== null || error !== null);

  const handleAnalyze = async () => {
    if (!canAnalyze) return;
    const token = ++requestId.current;
    setSubmitting(true);
    setError(null);
    let response;
    try {
      response = await api.analyze(text);
    } catch {
      response = { kind: "error", code: "internal" } as const;
    }
    if (requestId.current !== token) return;
    setSubmitting(false);
    if (response.kind === "ok") {
      setResult(response.value);
    } else {
      setError(response.code === "badRequest" ? "badRequest" : "failed");
    }
  };

  const handleClear = () => {
    requestId.current += 1;
    setText("");
    setResult(null);
    setError(null);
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
    <AppShellTemplate
      header={
        <>
          {/* Takes the focus when the page opens (tabindex -1: from code only). */}
          <h1 className={styles.title} tabIndex={-1}>
            {t("local.title")}
          </h1>
          <a className={styles.link} href={PAGE_HASH.map}>
            {t("local.back")}
          </a>
        </>
      }
    >
      <div className={styles.layout}>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            void handleAnalyze();
          }}
        >
          <label className={styles.label} htmlFor={inputId}>
            {t("local.input.label")}
          </label>
          <p id={helpId} className={styles.help}>
            {t("local.input.help", { max: LOCAL_MAX_PILOTS })}
          </p>
          <textarea
            id={inputId}
            className={styles.textarea}
            rows={8}
            value={text}
            disabled={submitting}
            placeholder={t("local.input.placeholder")}
            aria-describedby={helpId}
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={!canAnalyze}>
              {submitting ? t("local.actions.analyzing") : t("local.actions.analyze")}
            </button>
            <button
              type="button"
              className={styles.button}
              disabled={!canClear}
              onClick={handleClear}
            >
              {t("local.actions.clear")}
            </button>
          </div>
          {error !== null && (
            <p role="alert" className={styles.error}>
              {error === "badRequest"
                ? t("local.errors.badRequest", { max: LOCAL_MAX_PILOTS })
                : t("local.errors.failed")}
            </p>
          )}
        </form>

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
    </AppShellTemplate>
  );
}
