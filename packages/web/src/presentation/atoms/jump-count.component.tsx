import { Trans, useTranslation } from "react-i18next";
import styles from "./jump-count.module.scss";

interface JumpCountProps {
  /** Null when not known. */
  readonly jumps: number | null;
  /** As the rings on the map. `danger`: an enemy seen in a kill. `intel`: told by intel chat. */
  readonly tone: "danger" | "intel";
}

/** How far a danger is, to be read at a glance: a big number on the color of its source. */
export function JumpCount({ jumps, tone }: JumpCountProps) {
  const { t } = useTranslation();
  const className = `${styles.block ?? ""} ${styles[tone] ?? ""}`;
  const number = <span className={styles.number} />;

  return jumps === null ? (
    // An image's name is what a button around it reads out in place of the "?".
    <span role="img" aria-label={t("alert.jumpsUnknown")} className={className}>
      <span className={styles.number}>?</span>
    </span>
  ) : (
    <span className={className}>
      <Trans i18nKey="alert.jumps" count={jumps} components={{ number }} />
    </span>
  );
}
