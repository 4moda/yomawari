import type { SystemSearchResponse, SystemSearchResponseSystem } from "@yomawari/shared/map";
import { useRef } from "react";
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

/**
 * A name box with the matching systems below it. While a new search loads, the last results
 * stay, so the list does not flicker. Enter picks the first match; after a pick the box keeps focus.
 */
export function SystemSearch({ text, onTextChange, result, onPick }: SystemSearchProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const shown =
    result.status === "ok"
      ? result.value.systems
      : result.status === "loading"
        ? (result.last?.systems ?? [])
        : [];
  const pick = (system: SystemSearchResponseSystem) => {
    onPick(system);
    input.current?.focus();
  };

  return (
    <div className={styles.search}>
      <input
        ref={input}
        type="search"
        className={styles.input}
        aria-label={t("search.label")}
        placeholder={t("search.placeholder")}
        value={text}
        onChange={(event) => {
          onTextChange(event.target.value);
        }}
        onKeyDown={(event) => {
          // Only a finished search: the last results may no longer match the text.
          const first = result.status === "ok" ? result.value.systems[0] : undefined;
          if (event.key === "Enter" && first !== undefined) pick(first);
        }}
      />
      {shown.length > 0 && (
        <ul className={styles.results} aria-label={t("search.results")}>
          {shown.map((system) => (
            <li key={system.id}>
              <button
                type="button"
                className={styles.result}
                onClick={() => {
                  pick(system);
                }}
              >
                <span>{system.name}</span>{" "}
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
