import type { DiplomacyRelation } from "@yomawari/shared/diplomacy";
import type { UniverseSystem } from "@yomawari/shared/universe";
import { useTranslation } from "react-i18next";
import { SecurityBadge } from "../atoms/security-badge.component";
import { ZkillLink } from "../atoms/zkill-link.component";
import { dotlanSystemUrl, zkillboardSystemUrl } from "../../domain/system-links.service";
import type { SystemMenuActions } from "../hooks/use-game-client.hook";
import { useSovereigntyHolder } from "../hooks/use-sovereignty-holder.hook";
import { useSystemActivity } from "../hooks/use-system-activity.hook";
import { SystemKillList } from "../molecules/system-kill-list.component";
import { SystemMenu } from "../molecules/system-menu.component";
import styles from "./system-dock.module.scss";

export type SelectedSystem = Pick<
  UniverseSystem,
  "id" | "name" | "securityStatus" | "securityBand"
> & {
  readonly regionName: string | null;
};

interface SystemDockProps {
  liveKills?: Parameters<typeof useSystemActivity>[1];
  system: SelectedSystem;
  /** Jumps from where the character is; null when that cannot be counted. */
  jumps: number | null;
  /** Who holds the system, seen from the character; null when nobody does or it is not known. */
  sovereignty: DiplomacyRelation | "claimed" | null;
  /** Without a login no one is a friend, which the note says in other words. */
  loggedIn: boolean;
  /** What the menu on the system's name can do; without it there is none. */
  menu?: SystemMenuActions;
  onClose: () => void;
}

const STATS = [
  ["jumps", "shipJumps"],
  ["shipKills", "shipKills"],
  ["podKills", "podKills"],
  ["npcKills", "npcKills"],
] as const;

/**
 * The system selected on the map, below it: one line about it and the last hour, then its latest
 * killmails.
 */
export function SystemDock({
  system,
  liveKills,
  jumps,
  sovereignty,
  loggedIn,
  menu,
  onClose,
}: SystemDockProps) {
  const { t, i18n } = useTranslation();
  const { stats, kills } = useSystemActivity(system.id, liveKills);
  const holder = useSovereigntyHolder(system.id, sovereignty !== null);
  const number = new Intl.NumberFormat(i18n.language);
  const sites = [
    ["zkillboard", zkillboardSystemUrl(system.id)],
    ["dotlan", dotlanSystemUrl(system.name)],
  ] as const;

  return (
    <section className={styles.dock} aria-label={t("system.heading")}>
      <div className={styles.header}>
        <div className={styles.summary}>
          <SystemMenu system={system} actions={menu}>
            <h2 className={styles.name} tabIndex={menu === undefined ? undefined : 0}>
              {system.name}{" "}
              <span title={t("system.security")}>
                <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />
              </span>
            </h2>
          </SystemMenu>
          {system.regionName !== null && <span>{system.regionName}</span>}
          {jumps !== null && <span>{t("report.jumps", { count: jumps })}</span>}
          {sovereignty !== null && (
            <span>
              {t(`system.sovereignty.${sovereignty}`)}
              {holder !== null && (
                <>
                  {" · "}
                  <ZkillLink
                    kind="alliance"
                    id={holder.allianceId}
                    name={holder.name}
                    className={styles.link}
                  >
                    {holder.name} [{holder.ticker}]
                  </ZkillLink>
                </>
              )}
            </span>
          )}
          {stats.status === "ok" ? (
            <div className={styles.hour}>
              <span className={styles.muted}>{t("system.stats.heading")}</span>
              <dl className={styles.stats}>
                {STATS.map(([label, field]) => (
                  <div key={field}>
                    <dt>{t(`system.stats.${label}`)}</dt>
                    <dd>{number.format(stats.value[field])}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : (
            <span className={styles.muted} role={stats.status === "failed" ? "alert" : undefined}>
              {t(`system.stats.${stats.status}`)}
            </span>
          )}
          {sites.map(([site, href]) => (
            <a
              key={site}
              className={styles.link}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("system.links.label", {
                system: system.name,
                site: t(`system.links.${site}`),
              })}
            >
              {t(`system.links.${site}`)}
            </a>
          ))}
        </div>
        <button
          type="button"
          className={styles.close}
          aria-label={t("system.close")}
          title={t("system.close")}
          onClick={onClose}
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>

      <div className={styles.kills}>
        {kills.status !== "ok" ? (
          <p className={styles.note} role={kills.status === "failed" ? "alert" : undefined}>
            {t(`system.kills.${kills.status}`)}
          </p>
        ) : (
          <>
            {/* Above the list: an old or incomplete list must not read as a quiet system. */}
            {kills.stale === true && (
              <p className={styles.note} role="alert">
                {t("system.kills.stale")}
              </p>
            )}
            {kills.value.missing !== null && (
              <p className={styles.note} role="status">
                {t(`system.kills.missing.${kills.value.missing}`)}
              </p>
            )}
            {kills.value.kills.length > 0 && !kills.value.personalized && (
              <p className={styles.note} role="status">
                {t(loggedIn ? "report.contactsMissing" : "feed.loggedOut")}
              </p>
            )}
            {kills.value.kills.length === 0 ? (
              <p className={styles.note}>{t("system.kills.empty")}</p>
            ) : (
              <SystemKillList kills={kills.value.kills} observedAt={kills.value.observedAt} />
            )}
          </>
        )}
      </div>
    </section>
  );
}
