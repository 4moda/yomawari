import { Locate, LocateFixed } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "./follow-toggle.module.scss";

interface FollowToggleProps {
  following: boolean;
  onChange: (following: boolean) => void;
}

/**
 * Switches whether the map follows the character. The name stays the same; `aria-pressed` and the
 * icon (with or without the filled centre) and colour say whether it is on.
 */
export function FollowToggle({ following, onChange }: FollowToggleProps) {
  const { t } = useTranslation();
  const label = t("location.follow");
  const Icon = following ? LocateFixed : Locate;

  return (
    <button
      type="button"
      className={styles.button}
      aria-label={label}
      aria-pressed={following}
      title={label}
      onClick={() => {
        onChange(!following);
      }}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}
