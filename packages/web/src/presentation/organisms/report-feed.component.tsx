import type { UniverseSystem } from "@yomawari/shared/universe";
import { PictureInPicture2 } from "lucide-react";
import { memo, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { NearPilot } from "../../domain/nearest-pilot.service";
import { type FeedFilter, feedEntries, sightingKeys } from "../../domain/report-feed.service";
import { ageMinutes } from "../../domain/report.value";
import type { Reports } from "../hooks/use-kill-reports.hook";
import { Heading } from "../atoms/heading.component";
import { IconButton } from "../atoms/icon-button.component";
import { Loading } from "../atoms/loading.component";
import { Text } from "../atoms/text.component";
import { ReportFeedControls } from "../molecules/report-feed-controls.component";
import { ReportFeedRow } from "../molecules/report-feed-row.component";
import styles from "./report-feed.module.scss";
import { useCountProblem } from "../providers/analytics.provider";

export type FeedSystem = Pick<UniverseSystem, "name" | "securityStatus" | "securityBand">;

interface ReportFeedProps {
  /** The same reports as the map's markers, with what is known about the answers. */
  reports: Reports;
  /** Every system by id; null while the universe file is not there. */
  systems: ReadonlyMap<number, FeedSystem> | null;
  /** Jumps by system id. Undefined while locating, null when distances are unavailable. */
  distances: ReadonlyMap<number, number> | null | undefined;
  /** Whom the jumps are counted from, by system, while there are several characters. */
  nearest?: ReadonlyMap<number, NearPilot> | undefined;
  /** The character's system has no stargates (J-space): why there are no jumps. */
  noGates?: boolean;
  /** A row was clicked. */
  onOpen: (systemId: number) => void;
  /** The sort and filters, kept by the parent: the feed starts over when it changes windows. */
  filter: FeedFilter;
  onFilterChange: (filter: FeedFilter) => void;
  /** Whose jumps the filter can choose. */
  characters?: readonly { readonly id: number; readonly name: string }[] | undefined;
  /** Shows a button that moves the feed to its own window. */
  onDetach?: (() => void) | undefined;
}

/** HH:MM on this computer's clock. */
function clockTime(time: number): string {
  return new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

// Keep the border for one normal report-update interval, even if another source renders meanwhile.
const FRESH_MS = 10_000;
const NO_FRESH: ReadonlySet<number> = new Set();

/** A fresh batch survives clock, standing and status updates without new sightings. */
function useFresh(
  { loaded, intelPending, records, reports }: Reports,
  feed: RefObject<HTMLElement | null>,
): ReadonlySet<number> {
  const kills = useMemo(() => (loaded ? sightingKeys([], records) : null), [loaded, records]);
  const intel = useMemo(
    () => (loaded && !intelPending ? sightingKeys(reports, []) : null),
    [loaded, intelPending, reports],
  );
  const [seen, setSeen] = useState({
    kills,
    intel,
    fresh: NO_FRESH,
  });

  // Track each source's first answer as its baseline; late Intel must not hide a new live kill.
  if (seen.kills !== kills || seen.intel !== intel) {
    const fresh = new Set<number>();
    for (const [before, next] of [
      [seen.kills, kills],
      [seen.intel, intel],
    ] as const) {
      if (before === null || next === null || before === next) continue;
      for (const [key, systemId] of next) if (!before.has(key)) fresh.add(systemId);
    }
    setSeen({
      kills,
      intel,
      fresh: !loaded ? NO_FRESH : fresh.size > 0 ? fresh : seen.fresh,
    });
  }

  const { fresh } = seen;
  useEffect(() => {
    if (fresh === NO_FRESH) return;
    // The visible Feed may be in a popup/PiP while the main page and its polling are hidden.
    const owner = feed.current?.ownerDocument.defaultView;
    if (!owner) return;
    const timer = owner.setTimeout(() => {
      setSeen((current) => (current.fresh === fresh ? { ...current, fresh: NO_FRESH } : current));
    }, FRESH_MS);
    return () => {
      owner.clearTimeout(timer);
    };
  }, [feed, fresh]);

  return fresh;
}

/**
 * The kills and intel sightings by system, nearest or newest first, with filters. It says what it does not
 * know (still loading, left out, old data) and never that anywhere is safe. Only the list scrolls;
 * the controls and notes above it stay in sight.
 *
 * It uses its rendered element to find the right window, so it can also be
 * drawn into another window (ADR 0016).
 *
 * Memoized: the page renders on every key typed into its search, and a full feed is slow to draw.
 */
export const ReportFeed = memo(function ReportFeed({
  reports: state,
  systems,
  distances,
  nearest,
  noGates = false,
  onOpen,
  filter,
  onFilterChange,
  characters,
  onDetach,
}: ReportFeedProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const feed = useRef<HTMLElement>(null);
  const fresh = useFresh(state, feed);
  const { reports, now, minutes, loaded, failed, historyFrom, truncated, personalized } = state;
  const { blockedUntil, staleSince } = state;
  const { records } = state;
  const loadFailed = !loaded && blockedUntil === null && failed;
  useCountProblem("kills_load", loadFailed);
  const isKnown = (id: number) => systems?.has(id) === true;
  const waiting =
    distances === undefined && (filter.maxJumps !== null || filter.sort === "nearest");
  const loading = (!loaded || waiting) && blockedUntil === null && !failed;
  const entries = waiting ? [] : feedEntries(reports, records, isKnown, distances ?? null, filter);
  // All that could be listed: the systems with a kill or intel.
  const everything = { ...filter, kind: "all" as const };
  const total = waiting ? 0 : feedEntries(reports, records, isKnown, null, everything).length;

  const note = (text: string, alert = false) => (
    <Text size="small" tone="muted" role={alert ? "alert" : "status"}>
      {text}
    </Text>
  );

  return (
    <section ref={feed} className={styles.feed} aria-labelledby={headingId}>
      <div className={styles.top}>
        <Heading as="h2" size="section" id={headingId}>
          {t("feed.heading")}
        </Heading>
        {onDetach !== undefined && (
          <IconButton
            label={t("feed.window.open")}
            title={t("feed.window.open")}
            onClick={onDetach}
          >
            <PictureInPicture2 size={18} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      <ReportFeedControls
        filter={filter}
        onChange={onFilterChange}
        located={distances !== null}
        characters={characters}
      />
      {blockedUntil !== null && note(t("feed.blocked", { time: clockTime(blockedUntil) }), true)}
      {loadFailed && note(t("feed.failed"), true)}
      {staleSince !== null &&
        blockedUntil === null &&
        note(t("feed.outOfDate", { time: staleSince }), true)}
      {loaded &&
        failed &&
        blockedUntil === null &&
        staleSince === null &&
        note(t("feed.stale"), true)}
      {state.intelFailed && note(t("feed.intelFailed"), true)}
      {historyFrom !== null &&
        staleSince === null &&
        note(t("feed.collecting", { count: ageMinutes(historyFrom, now) }))}
      {truncated && note(t("feed.truncated"))}
      {state.recordsTruncated && note(t("feed.recordsTruncated"))}
      {loaded &&
        !personalized &&
        note(
          t(
            state.contactsLoading
              ? "report.contactsLoading"
              : state.contactsMissing
                ? "report.contactsMissing"
                : "feed.loggedOut",
          ),
        )}
      {distances === null && note(t(noGates ? "feed.noGates" : "feed.noLocation"))}
      {entries.length < total && note(t("feed.showing", { shown: entries.length, total }))}
      {loading ? (
        <Loading label={t("feed.loading")} rows={4} />
      ) : systems === null ? (
        <Loading label={t("feed.noUniverse")} />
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
                      nearest={nearest?.get(entry.systemId)}
                      system={system}
                      systemNames={systems}
                      estimateIntelHull={state.intelFailed ? undefined : state.estimateIntelHull}
                      fresh={fresh.has(entry.systemId)}
                      onOpen={onOpen}
                    />
                  )
                );
              })}
            </ul>
          ) : (
            loaded &&
            !waiting && (
              <>
                <Text>
                  {t(
                    total > 0
                      ? "feed.noMatches"
                      : failed || staleSince !== null
                        ? "feed.noneLeft"
                        : truncated || state.recordsTruncated
                          ? "feed.noneShown"
                          : state.complete
                            ? "report.none"
                            : "feed.noneYet",
                    { minutes },
                  )}
                </Text>
                <Text size="small" tone="muted">
                  {t("feed.notSafe")}
                </Text>
              </>
            )
          )}
        </div>
      )}
    </section>
  );
});
