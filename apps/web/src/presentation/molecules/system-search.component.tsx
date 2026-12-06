import type { SystemSearchResponse, SystemSearchResponseSystem } from "@yomawari/shared/map";
import { useTranslation } from "react-i18next";
import { SecurityBadge } from "../atoms/security-badge.component";
import type { LoadState } from "../hooks/use-api-result.hook";
import styles from "./system-search.module.scss";

interface SystemSearchProps {
  text: string;
  onTextChange: (text: string) => void;
  /** The search for the current text; idle while the text is too short. */
  result: LoadState<SystemSearchResponse>;
  onPick: (system: SystemSearchResponseSystem) => void;
}

/** A name box with the matching systems below it. Nothing shows while a search is loading. */
export function SystemSearch({ text, onTextChange, result, onPick }: SystemSearchProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.search}>
      <input
        type="search"
        className={styles.input}
        aria-label={t("search.label")}
        placeholder={t("search.placeholder")}
        value={text}
        onChange={(event) => {
          onTextChange(event.target.value);
        }}
      />
      {result.status === "ok" && result.value.systems.length > 0 && (
        <ul className={styles.results} aria-label={t("search.results")}>
          {result.value.systems.map((system) => (
            <li key={system.id}>
              <button
                type="button"
                className={styles.result}
                onClick={() => {
                  onPick(system);
                }}
              >
                <span>{system.name}</span>
                <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {result.status === "ok" && result.value.systems.length === 0 && (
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
