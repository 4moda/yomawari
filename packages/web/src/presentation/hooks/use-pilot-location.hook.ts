import type { AuthSession } from "@yomawari/shared/auth";
import { useEffect, useState } from "react";
import type { AuthApi } from "../../application/auth-api.port";
import { useLocationApi } from "../providers/location-api.provider";

export type PilotLocation =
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
  {
    sharedSettings = false,
    characterAnsiblex = false,
    staticUniverseMap = false,
    latestSnapshot = false,
  }: {
    readonly sharedSettings?: boolean;
    readonly characterAnsiblex?: boolean;
    readonly staticUniverseMap?: boolean;
    readonly latestSnapshot?: boolean;
  } = {},
) {
  const locationApi = useLocationApi();
  const { characterId, createdAt } = session;
  const [location, setLocation] = useState<PilotLocation>(WAITING);
  const [verifiedEpoch, setVerifiedEpoch] = useState<number | null>(() =>
    document.visibilityState === "hidden" ? null : 0,
  );

  useEffect(() => {
    if (switching) return;
    let epoch = 0;
    const refresh = async (verify: boolean) => {
      const request = ++epoch;
      setLocation(WAITING);
      if (verify) setVerifiedEpoch(null);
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
            me.value.session.createdAt !== createdAt ||
            (me.value.sharedSettingsAvailable === true) !== sharedSettings ||
            (me.value.characterAnsiblexAvailable === true) !== characterAnsiblex ||
            (me.value.staticUniverseMapAvailable === true) !== staticUniverseMap ||
            (me.value.latestSnapshotAvailable === true) !== latestSnapshot
          ) {
            window.location.reload();
            return;
          }
          setVerifiedEpoch(request);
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
  }, [
    authApi,
    characterAnsiblex,
    characterId,
    createdAt,
    generation,
    locationApi,
    latestSnapshot,
    sharedSettings,
    staticUniverseMap,
    switching,
  ]);

  return {
    location: switching ? WAITING : location,
    selectionVerified: !switching && verifiedEpoch !== null,
    verifiedEpoch: switching ? null : verifiedEpoch,
  };
}
