import type { UniverseSystem } from "@yomawari/shared/universe";
import { PictureInPicture2 } from "lucide-react";
import { memo, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { type FeedFilter, feedEntries, sightingKeys } from "../../domain/report-feed.service";
import { ageMinutes } from "../../domain/report.value";
import type { Reports } from "../hooks/use-kill-reports.hook";
import { ReportFeedControls } from "../molecules/report-feed-controls.component";
import { ReportFeedRow } from "../molecules/report-feed-row.component";
import styles from "./report-feed.module.scss";

export type FeedSystem = Pick<UniverseSystem, "name" | "securityStatus" | "securityBand">;

interface ReportFeedProps {
  /** The same reports as the map's markers, with what is known about the answers. */
  reports: Reports;
  /** Every system by id; null while the universe file is not there. */
  systems: ReadonlyMap<number, FeedSystem> | null;
  /** Jumps from where the character is, by system id; null while they cannot be counted. */
  distances: ReadonlyMap<number, number> | null;
  /** The character's system has no stargates (J-space): why there are no jumps. */
  noGates?: boolean;
  /** A row was clicked. */
  onOpen: (systemId: number) => void;
  /** The sort and filters, kept by the parent: the feed starts over when it changes windows. */
  filter: FeedFilter;
  onFilterChange: (filter: FeedFilter) => void;
  /** Shows a button that moves the feed to its own window. */
  onDetach?: (() => void) | undefined;
}

/** HH:MM on this computer's clock. */
function clockTime(time: number): string {
  return new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/**
 * The systems with something that was not in the answer before, to light them up until the next
 * one. None for the first answer: everything would be new.
 *
 * Goes by the whole `state`, new with each answer: its `reports` stay the same array while they say
 * the same.
 */
function useFresh(state: Reports): ReadonlySet<number> {
  const [seen, setSeen] = useState<{
    state: Reports | null;
    keys: ReadonlyMap<string, number> | null;
    fresh: ReadonlySet<number>;
  }>({ state: null, keys: null, fresh: new Set() });
  // Set while rendering, not in an effect (react.dev: "You might not need an effect").
  if (seen.state !== state) {
    // Not before intel's first answer either, or everything it brings would light up.
    const keys =
      state.loaded && !state.intelPending ? sightingKeys(state.reports, state.records) : null;
    const before = seen.keys;
    const added =
      before === null || keys === null ? [] : [...keys].filter(([key]) => !before.has(key));
    setSeen({ state, keys, fresh: new Set(added.map(([, systemId]) => systemId)) });
  }
  return seen.fresh;
}

/**
 * The kills and intel sightings by system, nearest or newest first, with filters. It says what it does not
 * know (still loading, left out, old data) and never that anywhere is safe. Only the list scrolls;
 * the controls and notes above it stay in sight.
 *
 * Everything comes in as props and it uses no window or document of its own, so it can also be
 * drawn into another window (ADR 0016).
 *
 * Memoized: the page renders on every key typed into its search, and a full feed is slow to draw.
 */
export const ReportFeed = memo(function ReportFeed({
  reports: state,
  systems,
  distances,
  noGates = false,
  onOpen,
  filter,
  onFilterChange,
  onDetach,
}: ReportFeedProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const fresh = useFresh(state);
  const { reports, now, minutes, loaded, failed, historyFrom, truncated, personalized } = state;
  const { blockedUntil } = state;
  const { records } = state;
  const isKnown = (id: number) => systems?.has(id) === true;
  const entries = feedEntries(reports, records, isKnown, distances, filter);
  // All that could be listed: the systems with a kill or intel.
  const everything = { ...filter, kind: "all" as const };
  const total = feedEntries(reports, records, isKnown, null, everything).length;
  const sources = reports.some(({ intel }) => intel)
    ? ["zKillboard", t("report.intelSource")]
    : ["zKillboard"];

  const note = (text: string, alert = false) => (
    <p className={styles.note} role={alert ? "alert" : "status"}>
      {text}
    </p>
  );

  return (
    <section className={styles.feed} aria-labelledby={headingId}>
      <div className={styles.top}>
        <h2 id={headingId} className={styles.heading}>
          {t("feed.heading")}
        </h2>
        {onDetach !== undefined && (
          <button
            type="button"
            className={styles.detach}
            aria-label={t("feed.window.open")}
            title={t("feed.window.open")}
            onClick={onDetach}
          >
            <PictureInPicture2 size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <ReportFeedControls filter={filter} onChange={onFilterChange} located={distances !== null} />
      {blockedUntil !== null && note(t("feed.blocked", { time: clockTime(blockedUntil) }), true)}
      {!loaded && blockedUntil === null && note(t(failed ? "feed.failed" : "feed.loading"), failed)}
      {loaded && failed && blockedUntil === null && note(t("feed.stale"), true)}
      {state.intelFailed && note(t("feed.intelFailed"), true)}
      {historyFrom !== null && note(t("feed.collecting", { count: ageMinutes(historyFrom, now) }))}
      {truncated && note(t("feed.truncated"))}
      {state.recordsTruncated && note(t("feed.recordsTruncated"))}
      {loaded &&
        !personalized &&
        note(t(state.contactsMissing ? "report.contactsMissing" : "feed.loggedOut"))}
      {distances === null && note(t(noGates ? "feed.noGates" : "feed.noLocation"))}
      {entries.length < total && note(t("feed.showing", { shown: entries.length, total }))}
      {systems === null ? (
        note(t("feed.noUniverse"))
      ) : (
        <div className={styles.body}>
          {entries.length > 0 ? (
            <ul className={styles.list}>
              {entries.map((entry) => {
                const system = systems.get(entry.systemId);
                return (
                  system !== undefined && (
                    <ReportFeedRow
                      key={entry.systemId}
                      entry={entry}
                      system={system}
                      now={now}
                      fresh={fresh.has(entry.systemId)}
                      onOpen={onOpen}
                    />
                  )
                );
              })}
            </ul>
          ) : (
            loaded && (
              <>
                <p className={styles.line}>
                  {t(
                    total > 0
                      ? "feed.noMatches"
                      : failed
                        ? "feed.noneLeft"
                        : truncated || state.recordsTruncated
                          ? "feed.noneShown"
                          : state.complete
                            ? "report.none"
                            : "feed.noneYet",
                    { minutes },
                  )}
                </p>
                <p className={styles.note}>{t("feed.notSafe")}</p>
              </>
            )
          )}
          <p className={styles.note}>{t("report.source", { source: sources.join(", ") })}</p>
        </div>
      )}
    </section>
  );
});
