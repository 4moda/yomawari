import { Text } from "./text.component";
import styles from "./loading.module.scss";

interface LoadingProps {
  /** What is awaited. */
  readonly label: string;
  /** How many grey rows stand in for a list; none by default. */
  readonly rows?: number;
  /** What to do next, shown only when the wait is long. */
  readonly hint?: string;
}

/**
 * Stands where the first answer will be. It shows only when the wait is long enough to notice (SCSS),
 * so a quick answer does not flash; a reload keeps the old answer and does not use this.
 */
export function Loading({ label, rows = 0, hint }: LoadingProps) {
  return (
    <div className={styles.loading}>
      <Text role="status" size="medium" tone="muted">
        {label}
      </Text>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className={styles.row} data-testid="loading-row" aria-hidden="true" />
      ))}
      {hint !== undefined && (
        <div className={styles.hint}>
          <Text size="medium" tone="muted">
            {hint}
          </Text>
        </div>
      )}
    </div>
  );
}
