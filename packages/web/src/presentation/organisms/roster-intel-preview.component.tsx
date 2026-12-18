import type { AuthRosterResponse } from "@yomawari/shared/auth";
import { createIntelDictionary } from "@yomawari/shared/domain/intel/intel-dictionary.value";
import { IntelInterpreter } from "@yomawari/shared/domain/intel/intel-interpreter.service";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AuthApi } from "../../application/auth-api.port";
import {
  ReadRosterIntel,
  ROSTER_INTEL_REPORT_LIMIT,
  type RosterIntelReport,
} from "../../application/read-roster-intel.usecase";
import { useUniverse } from "../hooks/use-universe.hook";
import { useIntelLogs } from "../providers/intel-logs.provider";
import { useSettingsApi } from "../providers/settings-api.provider";

interface Authorized {
  readonly members: AuthRosterResponse["characters"];
  readonly channels: readonly string[];
  readonly minutes: number;
}

type Item = RosterIntelReport & { readonly id: number };
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "medium" });

/** Manual, read-only and explicitly opted in. Never connects to the normal Intel sender. */
export function RosterIntelPreview({
  actorId,
  generation,
  verifiedEpoch,
  api,
}: {
  readonly actorId: number;
  readonly generation: number;
  readonly verifiedEpoch: number | null;
  readonly api: AuthApi;
}) {
  const { t } = useTranslation();
  const heading = useId();
  const logs = useIntelLogs();
  const settings = useSettingsApi();
  const universe = useUniverse();
  const systems = universe.status === "ok" ? universe.value.systems : null;
  const folder = logs.folder;
  const scope =
    verifiedEpoch === null
      ? null
      : `${String(actorId)}:${String(generation)}:${String(verifiedEpoch)}`;
  const [authorization, setAuthorization] = useState<{
    scope: string;
    value: Authorized | null;
  } | null>(null);
  const authorized = authorization && authorization.scope === scope ? authorization.value : null;
  const [checked, setChecked] = useState<readonly number[]>([]);
  const [observations, setObservations] = useState<{
    reader: ReadRosterIntel;
    items: readonly Item[];
  } | null>(null);
  const [problem, setProblem] = useState<"permission" | "limit" | "read" | null>(null);
  const [busy, setBusy] = useState(false);
  const scan = useRef<AbortController | null>(null);
  const nextId = useRef(0);
  const reader = useMemo(() => {
    if (folder === null || systems === null) return null;
    const dictionary = createIntelDictionary(
      systems.map(({ id, name }) => ({ id: toSystemId(id), name })),
      [],
    );
    return new ReadRosterIntel(folder, new IntelInterpreter(dictionary));
  }, [folder, systems]);

  useEffect(() => {
    if (scope === null) return;
    const request = new AbortController();
    void Promise.resolve().then(async () => {
      const active = () => !request.signal.aborted;
      if (!active()) return;
      const [roster, saved] = await Promise.all([
        api.roster?.(request.signal).catch(() => null),
        settings.get(actorId).catch(() => null),
      ]);
      if (!active()) return;
      setAuthorization({
        scope,
        value:
          roster?.kind === "ok" &&
          roster.value.activeCharacterId === actorId &&
          roster.value.characters.some(({ characterId }) => characterId === actorId) &&
          saved?.kind === "ok"
            ? {
                members: roster.value.characters,
                channels: saved.value.intelChannels,
                minutes: saved.value.reportMinutes,
              }
            : null,
      });
    });
    return () => {
      request.abort();
    };
  }, [actorId, api, scope, settings]);

  useLayoutEffect(
    () => () => {
      scan.current?.abort();
    },
    [reader, scope],
  );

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
  const names = useMemo(() => new Map(systems?.map(({ id, name }) => [id, name])), [systems]);
  const items =
    authorized && observations && observations.reader === reader && !logs.needsPermission
      ? observations.items.filter(({ observerId }) =>
          selected.some(({ characterId }) => characterId === observerId),
        )
      : [];

  async function read() {
    if (!canRead || scan.current !== null) return;
    const attempt = new AbortController();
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
      if (attempt.signal.aborted || result.kind === "stale") return;
      if (result.kind !== "ok") {
        setProblem(result.kind);
        setObservations(null);
        return;
      }
      const added = result.reports.map((report) => ({ ...report, id: ++nextId.current }));
      setObservations((prior) => ({
        reader,
        items: [...added, ...(prior?.reader === reader ? prior.items : [])]
          .sort((a, b) => b.observedAt.localeCompare(a.observedAt))
          .slice(0, ROSTER_INTEL_REPORT_LIMIT),
      }));
    } finally {
      scan.current = null;
      setBusy(false);
    }
  }

  const status =
    problem === "permission"
      ? "auth.rosterIntelPermission"
      : problem === "limit"
        ? "auth.rosterIntelLimit"
        : problem === "read"
          ? "auth.rosterIntelReadError"
          : busy
            ? "auth.rosterIntelReading"
            : scope !== null && authorization?.scope === scope && authorized === null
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
                      scan.current?.abort();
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
      <button type="button" disabled={!canRead} onClick={() => void read()}>
        {t("auth.rosterIntelScan")}
      </button>
      {status && <p role="status">{t(status)}</p>}
      <ol>
        {items.map(({ id, observerId, systemId, observedAt, status: kind, count }) => {
          const observer = selected.find(
            ({ characterId }) => characterId === observerId,
          )?.characterName;
          const system = names.get(systemId);
          if (observer === undefined || system === undefined) return null;
          const label =
            kind === "sighting"
              ? "auth.rosterIntelSighting"
              : kind === "clear"
                ? "auth.rosterIntelClear"
                : "auth.rosterIntelNotVisible";
          return (
            <li key={id}>
              {observer}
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
