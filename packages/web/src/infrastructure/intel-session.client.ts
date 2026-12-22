import type { AuthSession } from "@yomawari/shared/auth";
import { streamSessionKey } from "../application/activity-api.port";
import type { IngestApi } from "../application/ingest-api.port";
import type { IntelApi } from "../application/intel-api.port";
import type { LocalIntelClient } from "./local-intel.client";
import type { LocalStandingClient } from "./local-standing.client";

export type IntelSessionState = {
  readonly owner: number | null;
  readonly key: string | null;
};

/** Returns the next session owner/key when the authenticated session changed, or null when unchanged. */
export function nextIntelSession(
  current: IntelSessionState,
  session: AuthSession | null,
): IntelSessionState | null {
  const owner = session?.characterId ?? null;
  const key = session === null ? null : streamSessionKey(session);
  if (current.owner === owner && current.key === key) return null;
  return { owner, key };
}

/**
 * Tracks the active Intel login boundary and binds ingest/reports calls to that session.
 * Standings and localIntel reset together on re-auth, character switch, or logout, and
 * stale in-flight calls from an earlier session never leak into the new session.
 */
export function createIntelSession(
  standings: Pick<LocalStandingClient, "setSession" | "subscribe" | "getRevision">,
  localIntel: Pick<LocalIntelClient, "setSession" | "ingest" | "reports">,
) {
  let state: IntelSessionState = { owner: null, key: null };
  let generation = 0;

  const isCurrent = (characterId: number, expectedGeneration: number): boolean =>
    state.owner === characterId && generation === expectedGeneration;

  return {
    currentOwner: (): number | null => state.owner,

    /** Applies a session update and returns true when the boundary changed and state was reset. */
    setSession: (session: AuthSession | null): boolean => {
      const next = nextIntelSession(state, session);
      if (next === null) return false;
      state = next;
      generation += 1;
      standings.setSession(next.owner, session?.createdAt ?? null);
      localIntel.setSession();
      return true;
    },

    ingestApi: {
      async post(events, characterId) {
        const expected = generation;
        if (!isCurrent(characterId, expected)) return { kind: "error", code: "unauthorized" };
        try {
          await localIntel.ingest(characterId, events);
          if (!isCurrent(characterId, expected)) return { kind: "error", code: "unauthorized" };
          return { kind: "ok", value: { accepted: events.length, duplicates: 0, ignored: 0 } };
        } catch {
          return {
            kind: "error",
            code: isCurrent(characterId, expected) ? "internal" : "unauthorized",
          };
        }
      },
    } satisfies IngestApi,

    intelApi: {
      subscribeToProof: standings.subscribe,
      getProofRevision: standings.getRevision,
      async reports(minutes, characterId?: number) {
        const expected = generation;
        if (characterId === undefined || !isCurrent(characterId, expected))
          return { kind: "error", code: "unauthorized" };
        try {
          const value = await localIntel.reports(characterId, minutes);
          if (!isCurrent(characterId, expected)) return { kind: "error", code: "unauthorized" };
          return { kind: "ok", value };
        } catch {
          return {
            kind: "error",
            code: isCurrent(characterId, expected) ? "internal" : "unauthorized",
          };
        }
      },
    } satisfies IntelApi,
  };
}
