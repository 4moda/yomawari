import styles from "./segmented-switch.module.scss";

interface SegmentedSwitchProps<T extends string> {
  /** What is switched, for a screen reader. */
  label: string;
  options: readonly { readonly value: T; readonly text: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** A row of toggle buttons, exactly one of them pressed. */
export function SegmentedSwitch<T extends string>({
  label,
  options,
  value,
  onChange,
}: SegmentedSwitchProps<T>) {
  return (
    <div className={styles.controls} role="group" aria-label={label}>
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            className={`${styles.button ?? ""} ${active ? (styles.active ?? "") : ""}`}
            aria-pressed={active}
            onClick={() => {
              if (!active) onChange(option.value);
            }}
          >
            {option.text}
          </button>
        );
      })}
    </div>
  );
}
