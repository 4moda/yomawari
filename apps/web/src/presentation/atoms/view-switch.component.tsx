import { useTranslation } from "react-i18next";
import styles from "./view-switch.module.scss";

/** The screens of the app. Page state for now; there is no router yet. */
export type AppView = "neighborhood" | "universe";

const VIEWS: readonly AppView[] = ["neighborhood", "universe"];

interface ViewSwitchProps {
  value: AppView;
  onChange: (view: AppView) => void;
}

/** One button per screen; the shown screen's button is pressed. */
export function ViewSwitch({ value, onChange }: ViewSwitchProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.views} role="group" aria-label={t("views.label")}>
      {VIEWS.map((view) => (
        <button
          key={view}
          type="button"
          className={styles.button}
          aria-pressed={view === value}
          onClick={() => {
            onChange(view);
          }}
        >
          {t(`views.${view}`)}
        </button>
      ))}
    </div>
  );
}
