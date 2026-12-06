import { NEIGHBORHOOD_MAX_JUMPS } from "@yomawari/shared/map";
import { useTranslation } from "react-i18next";
import styles from "./jump-select.module.scss";

/** 1 to the server's cap; 0 (the system alone) is not worth a map. */
const CHOICES = Array.from({ length: NEIGHBORHOOD_MAX_JUMPS }, (_, i) => i + 1);

interface JumpSelectProps {
  value: number;
  onChange: (jumps: number) => void;
}

/** How many jumps around the centre system the map shows. */
export function JumpSelect({ value, onChange }: JumpSelectProps) {
  const { t } = useTranslation();

  return (
    <label className={styles.field}>
      {t("jumps.label")}
      <select
        className={styles.select}
        value={value}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
      >
        {CHOICES.map((jumps) => (
          <option key={jumps} value={jumps}>
            {jumps}
          </option>
        ))}
      </select>
    </label>
  );
}
