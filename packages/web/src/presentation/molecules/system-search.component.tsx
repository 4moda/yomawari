import { useTranslation } from "react-i18next";
import type { SystemMatch } from "../../domain/system-search.service";
import { SecurityBadge } from "../atoms/security-badge.component";
import styles from "./system-search.module.scss";

export interface SystemSearchProps {
  text: string;
  onTextChange: (text: string) => void;
  /** The matches of the current text; null while the text is too short. */
  matches: readonly SystemMatch[] | null;
  /** Whether the systems to search are there. */
  status: "loading" | "ok" | "error";
  onPick: (system: SystemMatch) => void;
}

/**
 * A name box, focused as it appears, with the matching systems below it. Enter picks the first one.
 */
export function SystemSearch({ text, onTextChange, matches, status, onPick }: SystemSearchProps) {
  const { t } = useTranslation();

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
          const first = matches?.[0];
          if (event.key !== "Enter" || first === undefined) return;
          // Or the same press reaches what takes the focus after the pick.
          event.preventDefault();
          onPick(first);
        }}
      />
      {matches !== null && matches.length > 0 && (
        <ul className={styles.results} aria-label={t("search.results")}>
          {matches.map((system) => (
            <li key={system.id}>
              <button
                type="button"
                className={styles.result}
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
      {status === "ok" && matches?.length === 0 && (
        <p className={styles.message}>{t("search.noMatches")}</p>
      )}
      {status === "error" && matches !== null && (
        <p className={styles.message} role="alert">
          {t("search.failed")}
        </p>
      )}
    </div>
  );
}
