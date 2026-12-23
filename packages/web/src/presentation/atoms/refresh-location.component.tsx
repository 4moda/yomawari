import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
// The same box as the follow button beside it.
import styles from "./follow-toggle.module.scss";

/** Asks for the character's location now, instead of at the next poll. */
export function RefreshLocation({ onRefresh }: { readonly onRefresh: () => void }) {
  const { t } = useTranslation();
  const label = t("location.refresh");

  return (
    <button
      type="button"
      className={styles.button}
      aria-label={label}
      title={label}
      onClick={onRefresh}
    >
      <RefreshCw size={18} aria-hidden="true" />
    </button>
  );
}
