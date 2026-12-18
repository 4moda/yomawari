import type { SystemSearchResponse, SystemSearchResponseSystem } from "@yomawari/shared/map";
import { useTranslation } from "react-i18next";
import { SecurityBadge } from "../atoms/security-badge.component";
import type { LoadState } from "../hooks/use-api-result.hook";
import styles from "./system-search.module.scss";

export interface SystemSearchProps {
  text: string;
  onTextChange: (text: string) => void;
  /** The search for the current text; idle while the text is too short. */
  result: LoadState<SystemSearchResponse>;
  onPick: (system: SystemSearchResponseSystem) => void;
}

/**
 * A name box, focused as it appears, with the matching systems below it. While a new search loads,
 * the last results stay visible but cannot be picked. Enter picks the first current match.
 */
export function SystemSearch({ text, onTextChange, result, onPick }: SystemSearchProps) {
  const { t } = useTranslation();

  const shown =
    result.status === "ok"
      ? result.value.systemMatches
      : result.status === "loading"
        ? (result.last?.systemMatches ?? [])
        : [];

  return (
    <div className={styles.search}>
      <input
        type="search"
        autoFocus
        className={styles.input}
        aria-label={t("search.label")}
        placeholder={t("search.placeholder")}
        value={text}
        onChange={(event) => {
          onTextChange(event.target.value);
        }}
        onKeyDown={(event) => {
          // Only a finished search: the last results may no longer match the text.
          const first = result.status === "ok" ? result.value.systemMatches[0] : undefined;
          if (event.key !== "Enter" || first === undefined) return;
          // Or the same press reaches what takes the focus after the pick.
          event.preventDefault();
          onPick(first);
        }}
      />
      {shown.length > 0 && (
        <ul className={styles.results} aria-label={t("search.results")}>
          {shown.map((system) => (
            <li key={system.id}>
              <button
                type="button"
                className={styles.result}
                disabled={result.status === "loading"}
                onClick={() => {
                  onPick(system);
                }}
              >
                <span>{system.name}</span>{" "}
                <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {result.status === "ok" && result.value.systemMatches.length === 0 && (
        <p className={styles.message}>{t("search.noMatches")}</p>
      )}
      {result.status === "error" && (
        <p className={styles.message} role="alert">
          {t("search.failed")}
        </p>
      )}
    </div>
  );
}
