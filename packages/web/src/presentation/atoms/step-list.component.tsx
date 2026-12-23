import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "./step-list.module.scss";
import { Text } from "./text.component";

interface StepListProps {
  readonly steps: readonly { readonly text: string; readonly done?: boolean }[];
}

/** Numbered steps in order; those done are ticked. */
export function StepList({ steps }: StepListProps) {
  const { t } = useTranslation();
  return (
    <ol className={styles.steps}>
      {steps.map(({ text, done = false }, index) => (
        <li key={text} className={styles.step} data-done={done}>
          <span className={styles.mark}>
            {done ? <Check size={14} role="img" aria-label={t("guide.done")} /> : index + 1}
          </span>
          <Text as="span" tone={done ? "muted" : "normal"}>
            {text}
          </Text>
        </li>
      ))}
    </ol>
  );
}
