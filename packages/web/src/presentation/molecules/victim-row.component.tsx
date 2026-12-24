import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { KillRecord } from "../../domain/report.value";
import { shipClass } from "../../domain/ship-class.service";
import { Age } from "../atoms/age.component";
import { KillLabel } from "../atoms/kill-label.component";
import { PilotName } from "../atoms/pilot-name.component";
import { PodMarker } from "../atoms/pod-marker.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import { Text } from "../atoms/text.component";
import { ZkillLink } from "../atoms/zkill-link.component";
import styles from "./victim-row.module.scss";

interface VictimRowProps {
  kill: KillRecord;
  /** What the rows above do not say of who did it: "by 14 friends". */
  by?: ReactNode;
}

/**
 * What came of a kill, in one small line below those who did it: "Kill" or "Loss", the lost ship
 * (and the pod, if that went too), its pilot, and when.
 */
export function VictimRow({ kill: { killmailId, victim, pod, at }, by }: VictimRowProps) {
  const { t } = useTranslation();
  // A structure or a deployable has no pilot.
  const noName = t(victim.characterId === null ? "report.noPilot" : "report.unknownPilot");
  const killLink = t(victim.standing === "friendly" ? "report.lossLink" : "report.killLink", {
    pilot: victim.name ?? noName,
  });
  const shipName = victim.shipName ?? t("report.unknownShip");
  const groups = [victim.corporationName, victim.allianceName].filter((name) => !!name);

  return (
    <div className={styles.result}>
      <span className={styles.what}>
        <span className={styles.lost}>
          <span className={styles.label}>
            <Text as="span" size="small">
              <ZkillLink kind="kill" id={killmailId} label={killLink}>
                <KillLabel standing={victim.standing} />
              </ZkillLink>
            </Text>
          </span>
          <span className={styles.ship}>
            <ShipClassIcon shipClass={shipClass(victim.shipGroupId, victim.shipTypeId)} />
            <Text as="span" size="small" oneLine title={shipName}>
              <ZkillLink kind="ship" id={victim.shipTypeId} name={shipName}>
                {shipName}
              </ZkillLink>
            </Text>
            {pod && <PodMarker pod={pod} />}
          </span>
          <Text
            as="span"
            size="small"
            tone="muted"
            oneLine
            title={[victim.name ?? noName, ...groups].join(" · ")}
          >
            <PilotName
              name={victim.name}
              characterId={victim.characterId}
              who={victim}
              fallback={noName}
            />
          </Text>
        </span>
        {by}
      </span>
      <Text as="span" size="small" tone="muted">
        <Age at={at} />
      </Text>
    </div>
  );
}
