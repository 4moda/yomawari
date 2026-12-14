import { LOCAL_MAX_PILOTS, type LocalAnalyzeResponse } from "@yomawari/shared/local";
import { ClipboardPaste, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocalGangAlerts } from "../molecules/local-gang-alerts.component";
import { LocalPilotTable } from "../molecules/local-pilot-table.component";
import { looksLikeLocalList } from "../../domain/local-list.service";
import { usePasteText } from "../hooks/use-paste-text.hook";
import { useLocalApi } from "../providers/local-api.provider";
import styles from "./local-analysis.module.scss";

type LocalError = "clipboard" | "empty" | "badRequest" | "failed";

interface LocalAnalysisProps {
  /** Whether a paste anywhere on the page is taken as the Local list. */
  readonly listening: boolean;
  /** A list was pasted: the reader is to see this. */
  readonly onPaste: () => void;
}

/**
 * The Capsuleers page's Local analysis: reads the Local member list (pilot names, one per line),
 * pasted with Ctrl+V (only what looks like such a list) or read from the clipboard by the import button, and shows the overall verdict
 * (`safe` / `caution` / `leave`), the counts, the gangs and the pilots.
 */
export function LocalAnalysis({ listening, onPaste }: LocalAnalysisProps) {
  const { t } = useTranslation();
  const api = useLocalApi();
  const headingId = useId();
  const importButton = useRef<HTMLButtonElement>(null);
  const page = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LocalAnalyzeResponse | null>(null);
  const [error, setError] = useState<LocalError | null>(null);
  // Monotonic token so a stale response never overwrites a newer import or Clear.
  const requestId = useRef(0);

  const canClear = busy || result !== null || error !== null;

  const analyze = async (read: () => Promise<string>) => {
    const token = ++requestId.current;
    setBusy(true);
    setError(null);
    // The old result goes at once, so it never shows with a new error, and the new one (or its
    // message) is in sight.
    setResult(null);
    if (page.current !== null) page.current.scrollTop = 0;
    const finish = (failure: LocalError | null) => {
      setBusy(false);
      setError(failure);
    };

    let text: string;
    try {
      // Throws when the permission is denied, and where there is no clipboard API (plain http).
      text = await read();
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

  // A paste starts over, also while another list is still being analyzed. Anything else pasted by
  // mistake is left alone.
  usePasteText(listening, (text) => {
    if (!looksLikeLocalList(text)) return;
    onPaste();
    void analyze(() => Promise.resolve(text));
  });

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
          hostile: result.pilots.filter((p) => p.relation === "hostile").length,
          neutral: result.pilots.filter((p) => p.relation === "neutral").length,
          friendly: result.pilots.filter((p) => p.relation === "friendly").length,
        };

  return (
    <section ref={page} className={styles.page} aria-labelledby={headingId}>
      <div className={styles.content}>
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
              if (!busy) void analyze(() => navigator.clipboard.readText());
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
              <span className={styles["verdict-label"]}>
                {t(`local.verdict.${result.verdict}`)}
              </span>
              <dl className={styles.counts}>
                {(["total", "hostile", "neutral", "friendly"] as const).map((key) => (
                  <div key={key}>
                    <dt>{t(`local.counts.${key}`)}</dt>
                    <dd>{counts[key]}</dd>
                  </div>
                ))}
              </dl>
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
            {/* A new result starts with its rows closed. */}
            <LocalPilotTable key={result.analyzedAt} pilots={result.pilots} />
          </section>
        )}
      </div>
    </section>
  );
}
