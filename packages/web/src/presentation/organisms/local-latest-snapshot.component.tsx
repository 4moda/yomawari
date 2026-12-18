import type { UniverseFile } from "@yomawari/shared/universe";
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import type { AuthRosterResponse } from "@yomawari/shared/auth";
import type { AuthApi } from "../../application/auth-api.port";
import { useTranslation } from "react-i18next";
import type {
  LatestSnapshotRow,
  LatestSnapshotSource,
} from "../../application/latest-snapshot.port";
import { jumpDistances } from "../../domain/jump-distance.service";

import type { FeedFilter } from "../../domain/report-feed.service";
import { useFeedFilter } from "../hooks/use-feed-filter.hook";
import { ReportFeedControls } from "../molecules/report-feed-controls.component";
import styles from "./local-latest-snapshot.module.scss";

const CHARACTER_FEED_FILTER = "yomawari.local-switch-preview.character-feed-filter";

export interface SnapshotCharacterView {
  readonly activeCharacterId: number;
  readonly viewedCharacterId: number;
  readonly onViewCharacter: (characterId: number) => void;
  readonly api: AuthApi;
  readonly onlineLocations: readonly { readonly characterId: number; readonly systemId: number }[];
}

const pageIsHidden = () => document.visibilityState === "hidden";
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "medium" });

/** Mounted only for one verified selection/view epoch; no rows or requests survive unmount. */
export function LocalLatestSnapshot({
  source,
  universe,
  playerSystemId,
  characterView,
}: {
  readonly source: LatestSnapshotSource;
  readonly universe: UniverseFile | null;
  readonly playerSystemId: number | null;
  readonly characterView?: SnapshotCharacterView | undefined;
}) {
  const { t } = useTranslation();
  const heading = useId();
  const [rows, setRows] = useState<SnapshotRows>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const active = () => !controller.signal.aborted && !pageIsHidden();
    // Skip the render probe in React StrictMode, and an already hidden/removed preview.
    void Promise.resolve().then(async () => {
      if (!active()) return;
      const result = await source(controller.signal).catch(() => null);
      if (active()) setRows(result);
    });
    return () => {
      controller.abort();
    };
  }, [source]);
  return (
    <section aria-labelledby={heading}>
      <h2 id={heading}>{t("auth.switchSnapshotTitle")}</h2>
      {characterView === undefined ? (
        <LatestRows rows={rows} universe={universe} systemId={playerSystemId} />
      ) : (
        <CharacterLatestRows
          view={characterView}
          rows={rows}
          universe={universe}
          playerSystemId={playerSystemId}
        />
      )}
    </section>
  );
}

type SnapshotRows = readonly LatestSnapshotRow[] | null | undefined;

function useSnapshotRoster(api: AuthApi, activeCharacterId: number) {
  const [roster, setRoster] = useState<AuthRosterResponse["characters"] | null>();
  useEffect(() => {
    const controller = new AbortController();
    const active = () => !controller.signal.aborted && !pageIsHidden();
    void Promise.resolve().then(async () => {
      if (!active()) return;
      const result = await api.roster?.(controller.signal).catch(() => null);
      if (!active()) return;
      setRoster(
        result?.kind === "ok" &&
          result.value.activeCharacterId === activeCharacterId &&
          result.value.characters.some(({ characterId }) => characterId === activeCharacterId)
          ? result.value.characters
          : null,
      );
    });
    return () => {
      controller.abort();
    };
  }, [activeCharacterId, api]);
  return roster;
}

function CharacterLatestRows({
  view,
  rows,
  universe,
  playerSystemId,
}: {
  readonly view: SnapshotCharacterView;
  readonly rows: SnapshotRows;
  readonly universe: UniverseFile | null;
  readonly playerSystemId: number | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const roster = useSnapshotRoster(view.api, view.activeCharacterId);
  const [filter, setFilter] = useFeedFilter(CHARACTER_FEED_FILTER);
  const viewed =
    roster?.find(({ characterId }) => characterId === view.viewedCharacterId) ??
    roster?.find(({ characterId }) => characterId === view.activeCharacterId);
  const viewedId = viewed?.characterId;
  const systemId =
    viewedId === undefined
      ? null
      : viewedId === view.activeCharacterId
        ? playerSystemId
        : (view.onlineLocations.find(({ characterId }) => characterId === viewedId)?.systemId ??
          null);
  const located = systemId !== null && universe !== null;
  const tabId = (characterId: number) => `${id}-${String(characterId)}`;
  const panelId = `${id}-reports`;

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!roster) return;
    let next: number;
    if (event.key === "ArrowRight") next = (index + 1) % roster.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + roster.length) % roster.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = roster.length - 1;
    else return;
    const target = roster[next];
    if (!target) return;
    event.preventDefault();
    view.onViewCharacter(target.characterId);
    document.getElementById(tabId(target.characterId))?.focus();
  }

  return (
    <>
      {roster === undefined && <p role="status">{t("auth.loadingCharacters")}</p>}
      {roster === null && <p role="status">{t("auth.rosterUnavailable")}</p>}
      {roster && (
        <div
          className={styles.characters}
          role="tablist"
          aria-label={t("auth.switchSnapshotCharacters")}
        >
          {roster.map(({ characterId, characterName }, index) => (
            <button
              type="button"
              key={characterId}
              id={tabId(characterId)}
              role="tab"
              aria-selected={viewedId === characterId}
              tabIndex={viewedId === characterId ? 0 : -1}
              aria-controls={panelId}
              onClick={() => {
                view.onViewCharacter(characterId);
              }}
              onKeyDown={(event) => {
                moveTab(event, index);
              }}
            >
              {characterName ?? t("auth.unnamedCharacter", { id: characterId })}
            </button>
          ))}
        </div>
      )}
      <div
        id={panelId}
        {...(viewedId === undefined
          ? {}
          : { role: "tabpanel", "aria-labelledby": tabId(viewedId), tabIndex: 0 })}
      >
        {viewedId !== undefined && (
          <>
            <ReportFeedControls
              filter={filter}
              onChange={setFilter}
              located={located}
              showKind={false}
            />
            {!located && <p role="status">{t("auth.switchSnapshotUnknownDistance")}</p>}
          </>
        )}
        <LatestRows rows={rows} universe={universe} systemId={systemId} filter={filter} />
      </div>
    </>
  );
}

function LatestRows({
  rows,
  universe,
  systemId,
  filter,
}: {
  readonly rows: SnapshotRows;
  readonly universe: UniverseFile | null;
  readonly systemId: number | null;
  readonly filter?: FeedFilter;
}) {
  const { t } = useTranslation();
  const names = useMemo(
    () => new Map(universe?.systems.map(({ id, name }) => [id, name])),
    [universe],
  );
  const distances = useMemo(
    () =>
      universe === null || systemId === null ? null : jumpDistances(universe.stargates, systemId),
    [universe, systemId],
  );

  const shownRows = useMemo(() => {
    if (!rows || distances === null || filter === undefined) return rows;
    const distance = (row: LatestSnapshotRow) =>
      distances.get(row.systemId) ?? Number.POSITIVE_INFINITY;
    const max = filter.maxJumps;
    const filtered = max === null ? rows : rows.filter((row) => distance(row) <= max);
    return filter.sort === "nearest"
      ? filtered.toSorted((a, b) => {
          const first = distance(a);
          const second = distance(b);
          return first === second ? 0 : first - second;
        })
      : filtered;
  }, [distances, filter, rows]);

  return (
    <>
      {shownRows === undefined ? (
        <p role="status">{t("auth.switchSnapshotLoading")}</p>
      ) : shownRows === null ? (
        <p role="status">{t("auth.switchSnapshotUnavailable")}</p>
      ) : shownRows.length === 0 ? (
        <p>{rows?.length === 0 ? t("auth.switchSnapshotEmpty") : t("feed.noMatches")}</p>
      ) : (
        <ol>
          {shownRows.map(({ id, systemId, occurredAt }) => {
            const distance = distances?.get(systemId);
            return (
              <li key={id}>
                {names.get(systemId) ?? t("auth.switchSnapshotSystem", { id: systemId })}
                {" · "}
                <time dateTime={occurredAt}>{time.format(Date.parse(occurredAt))}</time>
                {distance === undefined ? null : (
                  <>
                    {" · "}
                    {t("auth.switchSnapshotDistance", { count: distance })}
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
