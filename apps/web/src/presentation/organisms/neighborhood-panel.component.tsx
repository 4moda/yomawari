import type { NeighborhoodResponse } from "@yomawari/shared/map";
import { useTranslation } from "react-i18next";
import { SecurityBadge } from "../atoms/security-badge.component";
import type { LoadState } from "../hooks/use-api-result.hook";
import styles from "./neighborhood-panel.module.scss";
import { StarMap } from "./star-map.component";

interface NeighborhoodPanelProps {
  /** The neighbourhood of the picked system; idle before a system is picked. */
  result: LoadState<NeighborhoodResponse>;
  jumps: number;
  /** Called with a system clicked on the map, to centre on it. */
  onPick: (systemId: number) => void;
}

/** The map area: a hint, the loading and error states, or the centre system and its map. */
export function NeighborhoodPanel({ result, jumps, onPick }: NeighborhoodPanelProps) {
  const { t } = useTranslation();

  if (result.status === "idle") return <p className={styles.message}>{t("map.hint")}</p>;
  if (result.status === "error") {
    return (
      <p className={styles.message} role="alert">
        {t(result.code === "notFound" ? "map.notFound" : "map.failed")}
      </p>
    );
  }
  // While the next map loads, the last one stays, so the map keeps the keyboard focus.
  const value = result.status === "ok" ? result.value : result.last;
  if (value === null) {
    return (
      <p className={styles.message} role="status">
        {t("map.loading")}
      </p>
    );
  }

  const { start, systems } = value;
  const centre = systems.find((system) => system.id === start);
  if (centre === undefined) return null; // the server always lists the start first

  return (
    <section className={styles.panel} aria-labelledby="neighborhood-centre">
      <h2 id="neighborhood-centre" className={styles.centre}>
        {centre.name}{" "}
        <SecurityBadge securityStatus={centre.securityStatus} band={centre.securityBand} />
      </h2>
      {centre.point === null ? (
        <p className={styles.message}>{t("map.wormhole")}</p>
      ) : (
        <>
          {/* The summary would count the old map against the new jumps while loading. */}
          {result.status === "loading" ? (
            <p className={styles.message} role="status">
              {t("map.loading")}
            </p>
          ) : (
            <p className={styles.message}>{t("map.summary", { count: systems.length, jumps })}</p>
          )}
          <StarMap neighborhood={value} onPick={onPick} />
        </>
      )}
    </section>
  );
}
