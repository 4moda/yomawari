import type { UniverseSystem } from "@yomawari/shared/universe";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import type { NearPilot } from "../../domain/nearest-pilot.service";
import type { FeedEntry } from "../../domain/report-feed.service";
import type { IntelHullEstimator } from "../../application/intel-hull-evidence.usecase";
import { Age } from "../atoms/age.component";
import { CharacterPortrait } from "../atoms/character-portrait.component";
import { Heading } from "../atoms/heading.component";
import { SecurityBadge } from "../atoms/security-badge.component";
import { TextButton } from "../atoms/text-button.component";
import { Text } from "../atoms/text.component";
import { ReportEntries } from "./report-entries.component";
import styles from "./report-feed-row.module.scss";

/** How many kills a row shows. */
const ROW_KILLS = 3;

interface ReportFeedRowProps {
  entry: FeedEntry;
  /** Whom its jumps are counted from, when that is not plain. */
  nearest?: NearPilot | undefined;
  system: Pick<UniverseSystem, "name" | "securityStatus" | "securityBand">;
  systemNames?: ReadonlyMap<number, { readonly name: string }> | undefined;
  estimateIntelHull?: IntelHullEstimator | undefined;
  /** New since the answer before: lit up for a moment. */
  fresh: boolean;
  onOpen: (systemId: number) => void;
}

/**
 * One system of the feed. The whole row is clickable, since a button cannot hold the lists itself:
 * the system's button is the keyboard's way, and its click reaches the row like any other.
 */
function Row({
  entry,
  nearest,
  system,
  systemNames,
  estimateIntelHull,
  fresh,
  onOpen,
}: ReportFeedRowProps) {
  const { t } = useTranslation();
  const { systemId, kills, intel, jumps } = entry;

  return (
    <li
      className={`${styles.row ?? ""} ${fresh ? (styles.fresh ?? "") : ""}`}
      {...(fresh && { "data-fresh": true })}
      onClick={() => {
        onOpen(systemId);
      }}
    >
      <div className={styles.head}>
        <Heading as="h3" size="group">
          <TextButton aria-label={t("feed.open", { system: system.name })}>
            {system.name}
          </TextButton>
        </Heading>
        <Text as="span" size="medium">
          <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />
        </Text>
        <span className={styles.meta}>
          {nearest !== undefined && entry.jumps !== null && (
            <span className={styles.whose}>
              <CharacterPortrait
                key={nearest.characterId}
                characterId={nearest.characterId}
                name={nearest.name}
                size={16}
              />
            </span>
          )}
          <Text as="span" size="medium" tone="muted">
            <Age
              at={entry.at}
              format={(age) => (jumps === null ? age : t("feed.jumpsAge", { count: jumps, age }))}
            />
          </Text>
        </span>
      </div>
      <ReportEntries
        intel={intel}
        enemies={entry.enemies}
        kills={kills}
        limit={ROW_KILLS}
        expandable
        gateName={
          intel?.gateSystemId === undefined ? undefined : systemNames?.get(intel.gateSystemId)?.name
        }
        previousSystemNames={systemNames}
        historicalHull={
          estimateIntelHull === undefined ? undefined : { systemId, estimate: estimateIntelHull }
        }
      />
    </li>
  );
}

/**
 * Memoized: a feed has hundreds of pilots, and most rows say the same after the next answer. The
 * kills are compared one by one, not the entry, which each filtering makes anew.
 */
export const ReportFeedRow = memo(Row, (before, after) => {
  const [a, b] = [before.entry, after.entry];
  return (
    a.systemId === b.systemId &&
    a.at === b.at &&
    a.jumps === b.jumps &&
    before.nearest?.characterId === after.nearest?.characterId &&
    a.intel === b.intel &&
    a.enemies === b.enemies &&
    a.kills.length === b.kills.length &&
    a.kills.every((kill, i) => kill === b.kills[i]) &&
    before.system === after.system &&
    before.systemNames === after.systemNames &&
    before.estimateIntelHull === after.estimateIntelHull &&
    before.fresh === after.fresh &&
    before.onOpen === after.onOpen
  );
});
