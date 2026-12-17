import { useTranslation } from "react-i18next";
import type { VictimStanding } from "../../domain/report.value";
import styles from "./kill-label.module.scss";

/**
 * What a kill is to the viewer, by their standing towards the victim: a word, in a colour. The one
 * place that says which word and colour (docs/domain/contexts.md, "Kill label").
 */
const LABELS = {
  friendly: { word: "report.loss", hint: "report.standing.friendly" },
  neutral: { word: "report.kill", hint: "report.standing.neutral" },
  bad: { word: "report.kill", hint: "report.standing.bad" },
  terrible: { word: "report.kill", hint: "report.standing.terrible" },
} as const satisfies Record<VictimStanding, unknown>;

export function KillLabel({ standing }: { standing: VictimStanding }) {
  const { t } = useTranslation();
  const { word, hint } = LABELS[standing];

  return (
    <span className={styles[standing]} title={t(hint)} data-standing={standing}>
      {t(word)}
    </span>
  );
}
