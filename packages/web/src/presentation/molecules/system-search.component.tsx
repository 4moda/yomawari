import { useTranslation } from "react-i18next";
import type { SystemMatch } from "../../domain/system-search.service";
import { Input } from "../atoms/field.component";
import { ItemButton } from "../atoms/item-button.component";
import { SecurityBadge } from "../atoms/security-badge.component";
import { Text } from "../atoms/text.component";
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
      <Input
        type="search"
        autoFocus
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
              <ItemButton
                onClick={() => {
                  onPick(system);
                }}
              >
                <span className={styles.name}>{system.name}</span>{" "}
                <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />
              </ItemButton>
            </li>
          ))}
        </ul>
      )}
      {status === "ok" && matches?.length === 0 && (
        <div className={styles.message}>
          <Text tone="muted">{t("search.noMatches")}</Text>
        </div>
      )}
      {status === "error" && matches !== null && (
        <div className={styles.message}>
          <Text role="alert" tone="danger">
            {t("search.failed")}
          </Text>
        </div>
      )}
    </div>
  );
}
