import type { DiplomacyRelation } from "@yomawari/shared/diplomacy";
import type { UniverseSystem } from "@yomawari/shared/universe";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Heading } from "../atoms/heading.component";
import { IconButton } from "../atoms/icon-button.component";
import { Loading } from "../atoms/loading.component";
import { SecurityBadge } from "../atoms/security-badge.component";
import { Text } from "../atoms/text.component";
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
  /** How far this computer's clock is ahead of the server's, in ms. */
  clockOffset?: number;
  system: SelectedSystem;
  /** Jumps from where the character is; null when that cannot be counted. */
  jumps: number | null;
  /** Whom the jumps are counted from, when that is not plain. */
  jumpsFrom?: string | undefined;
  /** Who holds the system, seen from the character; null when nobody does or it is not known. */
  sovereignty: DiplomacyRelation | "claimed" | null;
  /** Without a login no one is a friend, which the note says in other words. */
  loggedIn: boolean;
  /** The contacts are still being read, which is no failure. */
  contactsLoading?: boolean;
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
  clockOffset = 0,
  jumps,
  jumpsFrom,
  sovereignty,
  loggedIn,
  contactsLoading = false,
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
        <Text as="div" size="medium">
          <div className={styles.summary}>
            <SystemMenu system={system} actions={menu}>
              <Heading as="h2" size="section" tabIndex={menu === undefined ? undefined : 0}>
                {system.name}{" "}
                <span title={t("system.security")}>
                  <SecurityBadge
                    securityStatus={system.securityStatus}
                    band={system.securityBand}
                  />
                </span>
              </Heading>
            </SystemMenu>
            {system.regionName !== null && <span>{system.regionName}</span>}
            {jumps !== null && (
              <span>
                {jumpsFrom === undefined
                  ? t("report.jumps", { count: jumps })
                  : t("report.jumpsFrom", { count: jumps, name: jumpsFrom })}
              </span>
            )}
            {sovereignty !== null && (
              <span>
                {t(`system.sovereignty.${sovereignty}`)}
                {holder !== null && (
                  <>
                    {" · "}
                    <ZkillLink kind="alliance" id={holder.allianceId} name={holder.name} prominent>
                      {holder.name} [{holder.ticker}]
                    </ZkillLink>
                  </>
                )}
              </span>
            )}
            {stats.status === "ok" ? (
              <div className={styles.hour}>
                <Text as="span" size="medium" tone="muted">
                  {t("system.stats.heading")}
                </Text>
                <dl className={styles.stats}>
                  {STATS.map(([label, field]) => (
                    <div key={field}>
                      <dt>
                        <Text as="span" size="medium" tone="muted">
                          {t(`system.stats.${label}`)}
                        </Text>
                      </dt>
                      <dd>
                        <Text as="span" size="medium" strong>
                          {number.format(stats.value[field])}
                        </Text>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : stats.status === "loading" ? (
              <Loading label={t("system.stats.loading")} />
            ) : (
              <Text as="span" size="medium" tone="muted" role="alert">
                {t("system.stats.failed")}
              </Text>
            )}
            {sites.map(([site, href]) => (
              <a
                key={site}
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
        </Text>
        <IconButton label={t("system.close")} title={t("system.close")} onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      </div>

      <div className={styles.kills}>
        {kills.status === "loading" ? (
          <Loading label={t("system.kills.loading")} rows={3} />
        ) : kills.status === "failed" ? (
          <Note alert>{t("system.kills.failed")}</Note>
        ) : (
          <>
            {/* Above the list: an old or incomplete list must not read as a quiet system. */}
            {kills.stale === true && <Note alert>{t("system.kills.stale")}</Note>}
            {kills.value.missing !== null && (
              <Note status>{t(`system.kills.missing.${kills.value.missing}`)}</Note>
            )}
            {kills.value.kills.length > 0 && !kills.value.personalized && (
              <Note status>
                {t(
                  !loggedIn
                    ? "feed.loggedOut"
                    : contactsLoading
                      ? "report.contactsLoading"
                      : "report.contactsMissing",
                )}
              </Note>
            )}
            {kills.value.kills.length === 0 ? (
              <Note>{t("system.kills.empty")}</Note>
            ) : (
              <SystemKillList kills={kills.value.kills} clockOffset={clockOffset} />
            )}
          </>
        )}
      </div>
    </section>
  );
}

function Note({
  alert = false,
  status = false,
  children,
}: {
  readonly alert?: boolean;
  readonly status?: boolean;
  readonly children: string;
}) {
  return (
    <Text size="medium" tone="muted" role={alert ? "alert" : status ? "status" : undefined}>
      {children}
    </Text>
  );
}
