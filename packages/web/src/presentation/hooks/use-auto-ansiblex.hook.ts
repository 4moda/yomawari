import type { AuthSession } from "@yomawari/shared/auth";
import type { AnsiblexAutoSyncStatusResponse } from "@yomawari/shared/jump-bridges";
import { useEffect, useRef, useState } from "react";
import type { AuthApi } from "../../application/auth-api.port";

export const AUTO_ANSIBLEX_TRIGGER_MS = 15 * 60_000;
const STATUS_MS = 60_000;
export type AutoAnsiblexStatus = "checking" | "unavailable" | AnsiblexAutoSyncStatusResponse;

const visible = () => document.visibilityState !== "hidden";

/** Account-browser lifetime only; neither the selected actor nor a view is a trigger. */
export function useAutoAnsiblex(
  api: AuthApi | undefined,
  session: Pick<AuthSession, "createdAt" | "expiresAt"> | null,
): AutoAnsiblexStatus {
  const createdAt = session?.createdAt;
  const expiresAt = session?.expiresAt;
  const key = createdAt && expiresAt ? `${createdAt}:${expiresAt}` : null;
  const lastKick = useRef<{ key: string; at: number } | null>(null);
  const [status, setStatus] = useState<{ key: string; value: AutoAnsiblexStatus } | null>(null);
  // A lost logout response may have ended this cookie. Do not resurrect the old proof
  // while the same binding is being checked again.
  if (status !== null && status.key !== key) setStatus(null);
  useEffect(() => {
    if (key === null || !api?.autoAnsiblexStatus || !api.triggerAutoAnsiblex) return;
    const bindingKey = key;
    let request: AbortController | null = null;
    let stopped = false;
    const publish = (value: AutoAnsiblexStatus) => {
      setStatus({ key: bindingKey, value });
    };

    async function tick() {
      if (stopped || request !== null || !visible()) return;
      const expiry = Date.parse(expiresAt ?? "");
      if (!(expiry > Date.now())) {
        publish("unavailable");
        stopped = true;
        return;
      }
      const attempt = new AbortController();
      request = attempt;
      const active = () => !attempt.signal.aborted && visible() && expiry > Date.now();
      try {
        const saved = await api?.autoAnsiblexStatus?.(attempt.signal).catch(() => null);
        if (!active()) return;
        if (saved?.kind === "error" && saved.code === "unauthorized") {
          stopped = true;
          publish("unavailable");
          return;
        }
        // Validate the browser binding, not the selected character; a different login may have
        // replaced this cookie from a neighboring tab.
        const me = await api
          ?.me(AbortSignal.any([attempt.signal, AbortSignal.timeout(10_000)]))
          .catch(() => null);
        if (!active()) return;
        if (me?.kind !== "ok") {
          if (me?.kind === "error" && me.code === "unauthorized") stopped = true;
          publish("unavailable");
          return;
        }
        if (
          !me.value.loginAvailable ||
          me.value.autoAnsiblexAvailable !== true ||
          me.value.session?.createdAt !== createdAt ||
          me.value.session?.expiresAt !== expiresAt
        ) {
          stopped = true;
          publish("unavailable");
          return;
        }
        publish(saved?.kind === "ok" ? saved.value : "unavailable");
        const now = Date.now();
        if (
          lastKick.current?.key !== bindingKey ||
          now - lastKick.current.at >= AUTO_ANSIBLEX_TRIGGER_MS
        ) {
          // A timeout may have accepted server work. Wait until the next cadence, never replay now.
          lastKick.current = { key: bindingKey, at: now };
          const trigger = await api?.triggerAutoAnsiblex?.(attempt.signal).catch(() => null);
          if (active() && trigger?.kind === "error" && trigger.code === "unauthorized") {
            stopped = true;
            publish("unavailable");
          }
        }
      } finally {
        if (request === attempt) request = null;
      }
    }

    const visibilityChanged = () => {
      if (visible()) void tick();
      else {
        request?.abort();
        request = null;
        publish("checking");
      }
    };
    const timer = setInterval(() => void tick(), STATUS_MS);
    void Promise.resolve().then(tick);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      stopped = true;
      request?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [api, createdAt, expiresAt, key]);
  return key === null || status?.key !== key ? "checking" : status.value;
}
