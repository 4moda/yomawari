import { useTranslation } from "react-i18next";
import type { KillRecord } from "../../domain/report.value";
import { Age } from "../atoms/age.component";
import { KillLabel } from "../atoms/kill-label.component";
import { PodMarker } from "../atoms/pod-marker.component";
import { ZkillLink } from "../atoms/zkill-link.component";
import { ParticipantRow } from "./participant-row.component";
import styles from "./victim-row.module.scss";

/**
 * The headline of a kill: the lost ship and its pilot in the same columns as everyone else, set
 * apart by a large picture, their weight and the colour of the standing, with "Kill" or "Loss" at the end and the
 * pod under the ship, if that went too.
 */
export function VictimRow({ kill: { killmailId, victim, pod, at } }: { kill: KillRecord }) {
  const { t } = useTranslation();
  // A structure or a deployable has no pilot.
  const noName = t(victim.characterId === null ? "report.noPilot" : "report.unknownPilot");
  const killLink = t(victim.standing === "friendly" ? "report.lossLink" : "report.killLink", {
    pilot: victim.name ?? noName,
  });

  return (
    <ParticipantRow
      className={`${styles.victim ?? ""} ${styles[victim.standing] ?? ""}`}
      pilot={victim}
      ship={victim}
      noName={noName}
      killmailId={killmailId}
      big
      mark={
        <ZkillLink kind="kill" id={killmailId} label={killLink}>
          <KillLabel standing={victim.standing} />
        </ZkillLink>
      }
      age={<Age at={at} />}
      extra={pod && <PodMarker pod={pod} />}
    />
  );
}
