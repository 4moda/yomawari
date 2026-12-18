import type { AuthSession } from "@yomawari/shared/auth";
import { useEffect, useState } from "react";
import type { AuthApi } from "../../application/auth-api.port";
import { useLocationApi } from "../providers/location-api.provider";

type PilotLocation =
  | { readonly kind: "waiting" | "unknown" }
  | { readonly kind: "located"; readonly systemId: number; readonly observedAt: number };
const WAITING: PilotLocation = { kind: "waiting" };
const UNKNOWN: PilotLocation = { kind: "unknown" };

/** No polling or local log source in the preview. On visibility return, revalidate selection
 * before asking for Location again. Older reads can never publish after an invalidation. */
export function usePilotLocation(
  session: AuthSession,
  generation: number,
  switching: boolean,
  authApi: Pick<AuthApi, "me"> | undefined,
): PilotLocation {
  const locationApi = useLocationApi();
  const { characterId, createdAt } = session;
  const [location, setLocation] = useState<PilotLocation>(WAITING);

  useEffect(() => {
    if (switching) return;
    let epoch = 0;
    const refresh = async (verify: boolean) => {
      const request = ++epoch;
      setLocation(WAITING);
      if (document.visibilityState === "hidden") return;
      try {
        if (verify) {
          const me = await authApi?.me();
          if (request !== epoch) return;
          if (me?.kind !== "ok") {
            setLocation(UNKNOWN);
            return;
          }
          if (
            !me.value.loginAvailable ||
            me.value.rosterAvailable !== true ||
            me.value.selectionGeneration !== generation ||
            me.value.session?.characterId !== characterId ||
            me.value.session.createdAt !== createdAt
          ) {
            window.location.reload();
            return;
          }
        }
        const result = await locationApi.current(characterId);
        if (request !== epoch) return;
        setLocation(
          result.kind === "ok"
            ? { kind: "located", systemId: result.value.systemId, observedAt: Date.now() }
            : UNKNOWN,
        );
      } catch {
        if (request === epoch) setLocation(UNKNOWN);
      }
    };
    const visibilityChanged = () => {
      void refresh(true);
    };
    void refresh(false);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      epoch += 1;
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [authApi, characterId, createdAt, generation, locationApi, switching]);

  return switching ? WAITING : location;
}
