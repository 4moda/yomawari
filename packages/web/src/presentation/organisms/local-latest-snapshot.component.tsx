import type { UniverseFile } from "@yomawari/shared/universe";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  LatestSnapshotRow,
  LatestSnapshotSource,
} from "../../application/latest-snapshot.port";
import { jumpDistances } from "../../domain/jump-distance.service";

const pageIsHidden = () => document.visibilityState === "hidden";
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "medium" });

/** Mounted only for one verified selection/view epoch; no rows or requests survive unmount. */
export function LocalLatestSnapshot({
  source,
  universe,
  playerSystemId,
}: {
  readonly source: LatestSnapshotSource;
  readonly universe: UniverseFile | null;
  readonly playerSystemId: number | null;
}) {
  const { t } = useTranslation();
  const heading = useId();
  const [rows, setRows] = useState<readonly LatestSnapshotRow[] | null | undefined>(undefined);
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
  const names = useMemo(
    () => new Map(universe?.systems.map(({ id, name }) => [id, name])),
    [universe],
  );
  const distances = useMemo(
    () =>
      universe === null || playerSystemId === null
        ? null
        : jumpDistances(universe.stargates, playerSystemId),
    [universe, playerSystemId],
  );

  return (
    <section aria-labelledby={heading}>
      <h2 id={heading}>{t("auth.switchSnapshotTitle")}</h2>
      {rows === undefined ? (
        <p role="status">{t("auth.switchSnapshotLoading")}</p>
      ) : rows === null ? (
        <p role="status">{t("auth.switchSnapshotUnavailable")}</p>
      ) : rows.length === 0 ? (
        <p>{t("auth.switchSnapshotEmpty")}</p>
      ) : (
        <ol>
          {rows.map(({ id, systemId, occurredAt }) => {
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
    </section>
  );
}
