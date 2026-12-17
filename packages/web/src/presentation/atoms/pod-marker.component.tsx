import type { PodLossDto } from "@yomawari/shared/activity";
import { useTranslation } from "react-i18next";
import styles from "./pod-marker.module.scss";

/**
 * Beside a lost ship whose pilot then lost the pod: "+ pod" and what the pod was worth, a link to
 * its killmail, which says when it was.
 */
export function PodMarker({ pod }: { pod: PodLossDto }) {
  const { t, i18n } = useTranslation();
  const time = new Intl.DateTimeFormat(i18n.language, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  }).format(new Date(pod.occurredAt));
  const value = new Intl.NumberFormat(i18n.language, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(pod.totalValue);
  const hint = t("report.podHint", { time, value });

  return (
    <a
      className={styles.pod}
      href={`https://zkillboard.com/kill/${String(pod.killmailId)}/`}
      target="_blank"
      rel="noopener noreferrer"
      title={hint}
      aria-label={hint}
      // A link of its own: not the click of the card around it, which goes to the map.
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      {t("report.pod")}
      {/* Left out where room is short: the hint has it. */}
      <span className={styles.value}> {value}</span>
    </a>
  );
}
