import type { AuthRosterResponse, AuthSession } from "@yomawari/shared/auth";
import { useEffect, useState } from "react";
import type { AuthApi } from "../../application/auth-api.port";
import type { SettingsApi } from "../../application/settings-api.port";

const RECHECK_MS = 30_000;
const LEASE_MS = 60_000;
const AUTH_TIMEOUT_MS = 10_000;

interface Authorized {
  readonly members: AuthRosterResponse["characters"];
  readonly channels: readonly string[];
  readonly minutes: number;
  readonly alertJumps: number;
  readonly alertSound: boolean;
}

type Proof = Authorized | "checking" | "unavailable";
export const intelPageVisible = () => document.visibilityState !== "hidden";

/** Verifies the account-browser binding, not the currently operated pilot. */
export function useRosterIntelAuthorization(
  api: AuthApi,
  settings: SettingsApi,
  session: Pick<AuthSession, "createdAt" | "expiresAt">,
  suspended: boolean,
): Proof {
  const { createdAt, expiresAt } = session;
  const key = `${createdAt}:${expiresAt}`;
  const [proof, setProof] = useState<{ key: string; value: Proof } | null>(null);
  if (proof !== null && (proof.key !== key || suspended)) setProof(null);
  useEffect(() => {
    if (suspended) return;
    let active: AbortController | null = null;
    let disposed = false;
    let rejected = false;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const publish = (value: Proof) => {
      setProof({ key, value });
    };
    const fail = () => {
      clearTimeout(expiry);
      publish("unavailable");
    };

    async function verify() {
      if (disposed || rejected || active !== null || !intelPageVisible()) return;
      const started = Date.now();
      const deadline = Date.parse(expiresAt);
      if (!(deadline > started)) {
        rejected = true;
        fail();
        return;
      }
      const attempt = new AbortController();
      active = attempt;
      const signal = AbortSignal.any([attempt.signal, AbortSignal.timeout(AUTH_TIMEOUT_MS)]);
      const current = () => !disposed && !attempt.signal.aborted && intelPageVisible();
      // A hung settings transport cannot outlive the previously authenticated lease.
      const timeout = setTimeout(() => {
        if (!current()) return;
        attempt.abort();
        if (active === attempt) active = null;
        fail();
      }, AUTH_TIMEOUT_MS);
      try {
        const me = await api.me(signal).catch(() => null);
        if (!current()) return;
        if (me?.kind !== "ok") {
          if (me?.kind === "error" && me.code === "unauthorized") rejected = true;
          fail();
          return;
        }
        const session = me.value.session;
        if (
          !me.value.loginAvailable ||
          !me.value.browserIntelAvailable ||
          session === null ||
          session.createdAt !== createdAt ||
          session.expiresAt !== expiresAt
        ) {
          rejected = true;
          fail();
          return;
        }
        // Current local read routes are actor-scoped. Use only the actor from this fresh proof as
        // their address; the resulting roster and Settings are shared by the whole account.
        const actor = session.characterId;
        const [roster, saved] = await Promise.all([
          api.roster?.(signal).catch(() => null),
          settings.get(actor).catch(() => null),
        ]);
        if (!current()) return;
        const remaining = Math.min(deadline - Date.now(), LEASE_MS - (Date.now() - started));
        if (
          remaining <= 0 ||
          roster?.kind !== "ok" ||
          roster.value.activeCharacterId !== actor ||
          !roster.value.characters.some(({ characterId }) => characterId === actor) ||
          saved?.kind !== "ok"
        ) {
          fail();
          return;
        }
        clearTimeout(expiry);
        publish({
          members: roster.value.characters,
          channels: saved.value.intelChannels,
          minutes: saved.value.reportMinutes,
          alertJumps: saved.value.alertJumps,
          alertSound: saved.value.alertSound,
        });
        expiry = setTimeout(fail, remaining);
      } finally {
        clearTimeout(timeout);
        if (active === attempt) active = null;
      }
    }

    const visibility = () => {
      if (intelPageVisible()) void verify();
      else {
        active?.abort();
        active = null;
        clearTimeout(expiry);
        publish("checking");
      }
    };
    void Promise.resolve().then(verify);
    const heartbeat = setInterval(() => void verify(), RECHECK_MS);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      disposed = true;
      active?.abort();
      clearTimeout(expiry);
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [api, createdAt, expiresAt, key, settings, suspended]);
  return !suspended && proof?.key === key ? proof.value : "checking";
}
