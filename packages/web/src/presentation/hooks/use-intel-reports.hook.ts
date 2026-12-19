import type { IntelReportsResponse } from "@yomawari/shared/intel";
import { REPORT_MINUTES_CHOICES, type ReportMinutes } from "@yomawari/shared/settings";
import { startTransition, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type IntelLine, type Seen, seeIntel } from "../../domain/intel-merge.service";
import type { PollTimer } from "../../application/poll-timer.port";
import { useIntelApi } from "../providers/intel-api.provider";
import { KILL_REPORTS_MAX_WAIT_MS, KILL_REPORTS_POLL_MS } from "./use-kill-reports.hook";
import { pollTimer } from "./use-own-window.hook";

/** The same tolerance as for the kill reports: each answer takes a different while to arrive. */
const CLOCK_TOLERANCE_MS = 5_000;

/**
 * Where a pilot was seen is kept as long as any report can stay, not only the chosen minutes: it
 * must still hold after the duration setting is changed.
 */
const SEEN_MS = Math.max(...REPORT_MINUTES_CHOICES) * 60_000;

export interface Intel {
  /** What intel said in the last `minutes`, on this computer's clock. */
  readonly lines: readonly IntelLine[];
  /** Where each named enemy was seen last, remembered over answers. */
  readonly seen: Seen;
  /** The time the ages are counted to. */
  readonly now: number;
  /** An answer has been read. */
  readonly loaded: boolean;
  /** The last try failed: what is here is older data, or nothing. */
  readonly failed: boolean;
  /** False when the server could not tell the friends apart: they may show as enemies. */
  readonly personalized: boolean;
}

const NONE: Intel = {
  lines: [],
  seen: new Map(),
  now: 0,
  loaded: false,
  failed: false,
  personalized: true,
};

const noProofSubscription = () => () => undefined;
const noProofRevision = () => 0;

function withoutStanding<T extends Intel>(intel: T): T {
  // Preserve the browser's raw Intel on disconnect, but stop treating any pilot as friendly.
  const lines = intel.lines.map((line) => ({
    ...line,
    pilots: line.pilots.map((pilot) => (pilot.friendly ? { ...pilot, friendly: false } : pilot)),
  }));
  return { ...intel, lines, personalized: false };
}

function toLines({ reports }: IntelReportsResponse, offset: number): IntelLine[] {
  return reports.map(({ systemId, reportedAt, status, pilots, ships, count }) => ({
    id: reportedAt,
    systemId,
    at: Date.parse(reportedAt) + offset,
    reportedAtUtc: reportedAt,
    status,
    pilots,
    ships,
    count,
  }));
}

/**
 * The reports of the character's intel lines of the last `minutes`, asked as often as the recent
 * kills are (also while only `ownWindow` shows them); null while logged out. A failure keeps what
 * is known, which still ages and goes, and doubles the wait, up to a minute.
 */
export function useIntelReports(
  characterId: number | null,
  ownWindow: Window | null,
  minutes: ReportMinutes,
  background: PollTimer | null = null,
  sessionKey?: string | null,
): Intel | null {
  const api = useIntelApi();
  const proofRevision = useSyncExternalStore(
    api.subscribeToProof ?? noProofSubscription,
    api.getProofRevision ?? noProofRevision,
  );
  // What is known stays over a change of `minutes`, until the next answer.
  const key = JSON.stringify([characterId, sessionKey]);
  const [state, setState] = useState({
    ...NONE,
    key,
    proofRevision,
    offset: null as number | null,
  });
  // Discard old reports even if a session or scope is switched away and back before a response.
  if (state.key !== key) setState({ ...NONE, key, proofRevision, offset: null });

  useEffect(() => {
    if (characterId === null) return;
    let ended = false;
    let asking = false;
    let wait = KILL_REPORTS_POLL_MS;
    const timer = pollTimer(ownWindow, () => void ask(), background);

    const ask = async () => {
      timer.cancel();
      asking = true;
      const result = await api.reports(minutes, characterId).catch(() => null);
      asking = false;
      if (ended) return;
      const now = Date.now();
      const answer = result?.kind === "ok" ? result.value : null;
      wait = answer ? KILL_REPORTS_POLL_MS : Math.min(wait * 2, KILL_REPORTS_MAX_WAIT_MS);
      startTransition(() => {
        setState((last) => {
          // Do not commit a result queued before the socket proof changed.
          if (api.getProofRevision && api.getProofRevision() !== proofRevision) return last;
          // An answer for another login says nothing about this one.
          const before =
            last.key !== key
              ? { ...NONE, key, proofRevision, offset: null }
              : last.proofRevision === proofRevision
                ? last
                : withoutStanding(last);
          let { offset } = before;
          if (answer) {
            const measured = now - Date.parse(answer.observedAt);
            if (offset === null || Math.abs(measured - offset) > CLOCK_TOLERANCE_MS)
              offset = measured;
          }
          const since = now - minutes * 60_000;
          const lines = (answer ? toLines(answer, offset ?? 0) : before.lines).filter(
            ({ at }) => at > since,
          );
          const next = {
            key,
            proofRevision,
            offset,
            lines,
            seen: seeIntel(before.seen, lines, now - SEEN_MS),
            now,
            loaded: answer !== null || before.loaded,
            failed: answer === null,
            personalized: answer ? answer.personalized : before.personalized,
          };
          // While there is nothing and nothing changes, nothing renders again.
          const unchanged =
            last.key === key &&
            last.proofRevision === proofRevision &&
            lines.length === 0 &&
            last.lines.length === 0 &&
            next.seen.size === last.seen.size &&
            next.loaded === last.loaded &&
            next.failed === last.failed &&
            next.personalized === last.personalized;
          return unchanged ? last : next;
        });
      });
      if (timer.wanted()) timer.start(wait);
    };
    const onVisibilityChange = () => {
      if (!timer.wanted()) timer.cancel();
      else if (timer.pending()) timer.move();
      else if (!asking) void ask();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (timer.wanted()) void ask();
    return () => {
      ended = true;
      timer.cancel();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [api, characterId, ownWindow, minutes, key, background, proofRevision]);

  return useMemo(() => {
    if (characterId === null) return null;
    // Another character's intel is not this one's: show nothing until the next answer.
    if (state.key !== key) return NONE;
    return state.proofRevision === proofRevision ? state : withoutStanding(state);
  }, [characterId, key, proofRevision, state]);
}
