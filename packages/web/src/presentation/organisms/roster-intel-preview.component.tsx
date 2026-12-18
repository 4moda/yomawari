import type { AuthSession } from "@yomawari/shared/auth";
import { createIntelDictionary } from "@yomawari/shared/domain/intel/intel-dictionary.value";
import { IntelInterpreter } from "@yomawari/shared/domain/intel/intel-interpreter.service";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AuthApi } from "../../application/auth-api.port";
import {
  readRosterLocalPositions,
  type RosterLocalPosition,
} from "../../application/read-local-move.usecase";
import {
  ReadRosterIntel,
  type RosterIntelReport,
} from "../../application/read-roster-intel.usecase";
import {
  advanceRosterIntelWarnings,
  type RosterIntelWarning,
} from "../../application/roster-intel-warning.usecase";
import {
  intelPageVisible,
  useRosterIntelAuthorization,
} from "../hooks/use-roster-intel-authorization.hook";
import { useSoundLocked } from "../hooks/use-sound-locked.hook";
import { useAlertTools } from "../providers/alerts.provider";
import { useUniverse } from "../hooks/use-universe.hook";
import { useIntelLogs } from "../providers/intel-logs.provider";
import { useSettingsApi } from "../providers/settings-api.provider";

interface PositionContext {
  readonly reader: ReadRosterIntel;
  readonly readScope: string;
  readonly online: ReadonlySet<number>;
}

export interface RosterIntelMirror {
  readonly ownerHidden: boolean;
  readonly rows: readonly { readonly eventId: number; readonly text: string }[];
}

const MONITOR_MS = 5_000;
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "medium" });

/** Explicit local preview. Neither manual nor automatic reading uses the normal Intel sender. */
export function RosterIntelPreview({
  session,
  suspended,
  api,
  onlineCharacterIds,
  onMirror,
}: {
  readonly session: AuthSession;
  readonly suspended: boolean;
  readonly api: AuthApi;
  readonly onlineCharacterIds: ReadonlySet<number>;
  readonly onMirror: (value: RosterIntelMirror | null) => void;
}) {
  const { t } = useTranslation();
  const heading = useId();
  const logs = useIntelLogs();
  const settings = useSettingsApi();
  const universe = useUniverse();
  const systems = universe.status === "ok" ? universe.value.systems : null;
  const stargates = universe.status === "ok" ? universe.value.stargates : null;
  const folder = logs.folder;
  const proof = useRosterIntelAuthorization(api, settings, session, suspended);
  const authorized = typeof proof === "string" ? null : proof;
  const [monitoring, setMonitoring] = useState(false);
  const [ownerHidden, setOwnerHidden] = useState(() => !intelPageVisible());
  const { sound } = useAlertTools();
  const soundOn = monitoring && authorized?.alertSound === true;
  const soundLocked = useSoundLocked(sound, soundOn);
  const soundAllowed = useRef(false);
  useLayoutEffect(() => {
    soundAllowed.current = soundOn && !suspended;
    return () => {
      soundAllowed.current = false;
    };
  }, [soundOn, suspended]);
  const [checked, setChecked] = useState<readonly number[]>([]);
  const [observations, setObservations] = useState<{
    reader: ReadRosterIntel;
    items: readonly RosterIntelReport[];
  } | null>(null);
  const [positionProof, setPositionProof] = useState<{
    readonly context: PositionContext;
    readonly positions: readonly RosterLocalPosition[];
  } | null>(null);
  const alertEpoch = useRef<{ readonly context: PositionContext; readonly since: number } | null>(
    null,
  );
  const [visualWarnings, setVisualWarnings] = useState<{
    readonly context: PositionContext;
    readonly warnings: readonly RosterIntelWarning[];
  } | null>(null);
  const [problem, setProblem] = useState<"permission" | "limit" | "read" | null>(null);
  const [busy, setBusy] = useState(false);
  const scan = useRef<AbortController | null>(null);
  const channelKey =
    authorized === null
      ? null
      : JSON.stringify(authorized.channels.map((channel) => channel.trim().toLowerCase()).sort());
  const [configuredChannels, setConfiguredChannels] = useState<string | null>(null);
  if (channelKey !== null && configuredChannels !== channelKey) setConfiguredChannels(channelKey);
  const reader = useMemo(() => {
    if (folder === null || systems === null || configuredChannels === null) return null;
    const dictionary = createIntelDictionary(
      systems.map(({ id, name }) => ({ id: toSystemId(id), name })),
      [],
    );
    return new ReadRosterIntel(folder, new IntelInterpreter(dictionary));
  }, [configuredChannels, folder, systems]);

  const selected =
    authorized?.members.flatMap(({ characterId, characterName }) =>
      characterName !== null && checked.includes(characterId)
        ? [{ characterId, characterName }]
        : [],
    ) ?? [];
  const canRead =
    authorized !== null &&
    selected.length > 0 &&
    authorized.channels.length > 0 &&
    reader !== null &&
    !logs.needsPermission &&
    problem !== "permission" &&
    !busy;
  const readScope =
    authorized === null
      ? null
      : JSON.stringify([
          session.createdAt,
          session.expiresAt,
          selected.map(({ characterId, characterName }) => [characterId, characterName]),
          authorized.channels,
          authorized.minutes,
          authorized.alertJumps,
        ]);
  useLayoutEffect(
    () => () => {
      scan.current?.abort();
    },
    [reader, readScope],
  );
  const [storedPositionContext, setPositionContext] = useState<PositionContext | null>(null);
  const positionAvailable =
    reader !== null && readScope !== null && !logs.needsPermission && problem !== "permission";
  let nextPositionContext = storedPositionContext;
  if (
    positionAvailable
      ? storedPositionContext?.reader !== reader ||
        storedPositionContext.readScope !== readScope ||
        storedPositionContext.online !== onlineCharacterIds
      : storedPositionContext !== null
  ) {
    // A later healthy authorization with identical roster contents is a new proof epoch.
    nextPositionContext = positionAvailable
      ? { reader, readScope, online: onlineCharacterIds }
      : null;
    setPositionContext(nextPositionContext);
    setPositionProof(null);
    setVisualWarnings(null);
  }
  const positionContext = nextPositionContext;
  const committedPositionContext = useRef<PositionContext | null>(null);
  useLayoutEffect(() => {
    committedPositionContext.current = positionContext;
    return () => {
      committedPositionContext.current = null;
      alertEpoch.current = null;
    };
  }, [positionContext]);

  // Drop any old proof on hide even when the scan was manual. A fresh read is required on return.
  useEffect(() => {
    const clearWhenHidden = () => {
      const hidden = !intelPageVisible();
      setOwnerHidden(hidden);
      if (hidden) {
        scan.current?.abort();
        alertEpoch.current = null;
        setPositionProof(null);
        setVisualWarnings(null);
      }
    };
    document.addEventListener("visibilitychange", clearWhenHidden);
    return () => {
      document.removeEventListener("visibilitychange", clearWhenHidden);
    };
  }, []);
  useEffect(() => {
    if (!positionProof?.positions.length) return;
    const expiry = Math.min(...positionProof.positions.map(({ expiresAt }) => expiresAt));
    const timer = setTimeout(
      () => {
        setPositionProof((current) =>
          current === positionProof
            ? {
                ...current,
                positions: current.positions.filter(({ expiresAt }) => expiresAt > Date.now()),
              }
            : current,
        );
      },
      Math.max(0, expiry - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [positionProof]);

  function pause() {
    scan.current?.abort();
    alertEpoch.current = null;
    setPositionProof(null);
    setVisualWarnings(null);
    setMonitoring(false);
  }
  const names = useMemo(() => new Map(systems?.map(({ id, name }) => [id, name])), [systems]);
  const items =
    authorized && observations && observations.reader === reader && !logs.needsPermission
      ? observations.items
      : [];

  const localPositions =
    positionProof !== null && positionProof.context === positionContext && problem === null
      ? positionProof.positions
      : [];
  const positionByCharacter = new Map(
    localPositions.map(({ characterId, systemId }) => [characterId, names.get(systemId)]),
  );

  const currentWarningTargets = new Map(
    localPositions.map(({ characterId, systemId }) => [characterId, systemId]),
  );
  const warnings =
    monitoring && visualWarnings !== null && visualWarnings.context === positionContext
      ? visualWarnings.warnings
      : [];

  const rows = warnings.flatMap(({ eventId, systemId, targets }) => {
    const system = names.get(systemId);
    const targetNames = selected
      .filter(({ characterId }) =>
        targets.some(
          (target) =>
            target.characterId === characterId &&
            currentWarningTargets.get(characterId) === target.localSystemId,
        ),
      )
      .map(({ characterName }) => characterName);
    return system === undefined || targetNames.length === 0 || ownerHidden || suspended
      ? []
      : [
          {
            eventId,
            text: t("auth.rosterIntelNearbyWarning", { system, targets: targetNames.join(", ") }),
          },
        ];
  });
  useLayoutEffect(() => {
    onMirror({ ownerHidden, rows });
  }, [onMirror, ownerHidden, rows]);
  useLayoutEffect(
    () => () => {
      onMirror(null);
    },
    [onMirror],
  );

  async function read(automatic = false) {
    if (!canRead || scan.current !== null || !intelPageVisible()) return;
    const attempt = new AbortController();
    const isCurrent = () => !attempt.signal.aborted && intelPageVisible();
    scan.current = attempt;
    setBusy(true);
    setProblem(null);
    try {
      const result = await reader.scan(
        selected,
        authorized.channels,
        authorized.minutes,
        attempt.signal,
      );
      if (!isCurrent() || result.kind === "stale") return;
      if (result.kind !== "ok") {
        setProblem(result.kind);
        setObservations(null);
        setPositionProof(null);
        setVisualWarnings(null);
        alertEpoch.current = null;
        setMonitoring(false);
        return;
      }
      setObservations({ reader, items: result.reports });
      if (folder === null || systems === null || positionContext === null) return;
      const positionCurrent = () =>
        isCurrent() && committedPositionContext.current === positionContext;
      const positions = await readRosterLocalPositions(
        folder,
        selected.filter(({ characterId }) => positionContext.online.has(characterId)),
        systems,
        positionCurrent,
      );
      if (!positionCurrent()) return;
      setPositionProof({ context: positionContext, positions });
      if (!automatic || stargates === null) return;
      const epoch = alertEpoch.current;
      const now = Date.now();
      if (epoch?.context !== positionContext) {
        // The first successful foreground scan is a baseline, including after recovery.
        alertEpoch.current = { context: positionContext, since: now };
        return;
      }
      const maxJumps = authorized.alertJumps;
      const previous = visualWarnings?.context === positionContext ? visualWarnings.warnings : [];
      const next = advanceRosterIntelWarnings(
        previous,
        result,
        localPositions,
        positions,
        stargates,
        {
          since: epoch.since,
          now,
          maxJumps,
        },
      );
      setVisualWarnings({ context: positionContext, warnings: next });
      // Each scan publishes new stream ids once. Muted or blocked ids are not queued.
      const newlyAppended = new Set(result.newlyAppendedIds);
      for (const warning of next) {
        if (newlyAppended.has(warning.eventId) && soundAllowed.current && sound.ready())
          sound.play("near");
      }
    } finally {
      scan.current = null;
      setBusy(false);
    }
  }

  const tick = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    tick.current = () => {
      void read(true);
    };
  });
  useEffect(() => {
    if (!monitoring || suspended) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const visibility = () => {
      clearInterval(timer);
      if (intelPageVisible())
        timer = setInterval(() => {
          tick.current();
        }, MONITOR_MS);
      else scan.current?.abort();
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
      scan.current?.abort();
    };
  }, [monitoring, suspended]);

  const status =
    problem === "permission"
      ? "auth.rosterIntelPermission"
      : problem === "limit"
        ? "auth.rosterIntelLimit"
        : problem === "read"
          ? "auth.rosterIntelReadError"
          : busy && !monitoring
            ? "auth.rosterIntelReading"
            : proof === "unavailable"
              ? "auth.rosterIntelUnavailable"
              : authorized !== null && authorized.channels.length === 0
                ? "auth.rosterIntelNoChannels"
                : null;

  return (
    <section aria-labelledby={heading}>
      <h2 id={heading}>{t("auth.rosterIntelTitle")}</h2>
      <p>{t("auth.rosterIntelHelp")}</p>
      {logs.supported && (
        <>
          <button
            type="button"
            onClick={() => {
              pause();
              void logs.chooseFolder().then(
                () => {
                  setProblem(null);
                },
                () => {
                  setProblem("read");
                },
              );
            }}
          >
            {t("auth.rosterIntelChoose")}
          </button>
          {(logs.needsPermission || problem === "permission") && (
            <button
              type="button"
              onClick={() => {
                void logs.allowReading().then(
                  () => {
                    setProblem(null);
                  },
                  () => {
                    setProblem("permission");
                  },
                );
              }}
            >
              {t("auth.rosterIntelAllow")}
            </button>
          )}
        </>
      )}
      {authorized !== null && (
        <fieldset>
          <legend>{t("auth.rosterIntelCharacters")}</legend>
          {authorized.members.map(
            ({ characterId, characterName }) =>
              characterName !== null && (
                <label key={characterId}>
                  <input
                    type="checkbox"
                    checked={checked.includes(characterId)}
                    onChange={(event) => {
                      pause();
                      const enable = event.currentTarget.checked;
                      setChecked((current) =>
                        enable
                          ? [...current, characterId]
                          : current.filter((id) => id !== characterId),
                      );
                    }}
                  />
                  {characterName}
                </label>
              ),
          )}
        </fieldset>
      )}
      <button type="button" disabled={!canRead || monitoring} onClick={() => void read()}>
        {t("auth.rosterIntelScan")}
      </button>
      {monitoring ? (
        <button type="button" onClick={pause}>
          {t("auth.rosterIntelPause")}
        </button>
      ) : (
        <button
          type="button"
          disabled={!canRead}
          onClick={() => {
            setMonitoring(true);
            void read();
          }}
        >
          {t("auth.rosterIntelStart")}
        </button>
      )}
      <p>
        {t(
          monitoring
            ? authorized === null
              ? "auth.rosterIntelMonitorWaiting"
              : "auth.rosterIntelMonitoring"
            : "auth.rosterIntelMonitorOff",
        )}
      </p>
      {status && <p role="status">{t(status)}</p>}
      {selected.map(({ characterId, characterName }) => {
        const system = positionByCharacter.get(characterId);
        return (
          <p key={characterId}>
            {system === undefined
              ? t("auth.rosterIntelLocalUnverified", { characterName })
              : t("auth.rosterIntelLocalConfirmed", { characterName, system })}
          </p>
        );
      })}
      {soundLocked && (
        <button
          type="button"
          onClick={() => {
            sound.unlock();
          }}
        >
          {t("alert.soundOff")}
        </button>
      )}
      <div role="status">
        {rows.map(({ eventId, text }) => (
          <p key={eventId}>{text}</p>
        ))}
      </div>
      <ol>
        {items.map(({ id, observerIds, systemId, observedAt, status: kind, count }) => {
          const observers = selected
            .filter(({ characterId }) => observerIds.includes(characterId))
            .map(({ characterName }) => characterName);
          const system = names.get(systemId);
          if (observers.length === 0 || system === undefined) return null;
          const label =
            kind === "sighting"
              ? "auth.rosterIntelSighting"
              : kind === "clear"
                ? "auth.rosterIntelClear"
                : "auth.rosterIntelNotVisible";
          return (
            <li key={id}>
              {observers.join(", ")}
              {" · "}
              {system}
              {" · "}
              {t(label)}
              {count === null ? null : (
                <>
                  {" · "}
                  {t("auth.rosterIntelCount", { count })}
                </>
              )}
              {" · "}
              <time dateTime={observedAt}>{time.format(Date.parse(observedAt))}</time>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
