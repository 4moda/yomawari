import type { LocalPilotDto } from "@yomawari/shared/local";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { characterPortraitUrl } from "../../domain/portrait-url.service";
import { PilotName } from "../atoms/pilot-name.component";
import { ReportImage } from "../atoms/report-image.component";
import styles from "./local-pilot-table.module.scss";

interface LocalPilotTableProps {
  /** Most dangerous first, as the server sorts them. */
  readonly pilots: readonly LocalPilotDto[];
}

/** The columns after the standing bar. */
const COLUMNS_AFTER_BAR = 5;

/**
 * The pilots in local, one compact row each: a bar in the colour of the standing, portrait and
 * "Name [TICKER]", the threat tag, kills / losses and the kills of the last 72 hours. The reasons
 * behind the tag show on hover, and under the row when opened. Friends are folded into one line.
 */
export function LocalPilotTable({ pilots }: LocalPilotTableProps) {
  const { t } = useTranslation();
  // The names of the rows whose reasons are open.
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [friendsShown, setFriendsShown] = useState(false);

  if (pilots.length === 0) {
    return <p className={styles.empty}>{t("local.table.empty")}</p>;
  }

  const others = pilots.filter((pilot) => pilot.relation !== "friendly");
  const friends = pilots.filter((pilot) => pilot.relation === "friendly");

  const toggle = (name: string) => {
    const next = new Set(open);
    if (!next.delete(name)) next.add(name);
    setOpen(next);
  };

  const bar = (relation: LocalPilotDto["relation"]) =>
    `${styles.bar ?? ""} ${styles[`rel-${relation}`] ?? ""}`;

  const row = (pilot: LocalPilotDto) => {
    const reasons = pilot.reasons.map((reason) => t(`local.threatReason.${reason}`)).join(", ");
    const expanded = open.has(pilot.name);
    const relation = t(`local.relation.${pilot.relation}`);
    const Chevron = expanded ? ChevronDown : ChevronRight;
    return (
      <Fragment key={pilot.name}>
        <tr title={reasons || undefined}>
          <td className={bar(pilot.relation)}>
            <span role="img" aria-label={relation} />
          </td>
          <th scope="row" className={styles.pilot}>
            <span className={styles.who}>
              <ReportImage
                src={
                  pilot.characterId === null ? null : characterPortraitUrl(pilot.characterId, 32)
                }
                label={pilot.name}
                alt=""
              />
              <PilotName
                name={pilot.name}
                characterId={pilot.characterId}
                who={pilot}
                className={styles.name}
              />
            </span>
          </th>
          <td
            className={styles[`class-${pilot.classification}`]}
            title={
              pilot.classification === "unknown" ? t("local.classification.unknownHint") : undefined
            }
          >
            {t(`local.classification.${pilot.classification}`)}
          </td>
          <td className={styles.number}>
            {pilot.kills === null || pilot.losses === null
              ? t("local.table.none")
              : t("local.table.ratio", { kills: pilot.kills, losses: pilot.losses })}
          </td>
          <td
            className={`${styles.number ?? ""} ${pilot.recentKillCount72h ? (styles.recent ?? "") : ""}`}
          >
            {pilot.recentKillCount72h ?? t("local.table.none")}
          </td>
          <td>
            {reasons !== "" && (
              <button
                type="button"
                className={styles.why}
                aria-expanded={expanded}
                aria-label={t("local.table.why", { name: pilot.name })}
                onClick={() => {
                  toggle(pilot.name);
                }}
              >
                <Chevron size={16} aria-hidden="true" />
              </button>
            )}
          </td>
        </tr>
        {expanded && (
          <tr>
            <td className={bar(pilot.relation)} />
            <td colSpan={COLUMNS_AFTER_BAR} className={styles.reasons}>
              {reasons}
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  return (
    <table className={styles.table} aria-label={t("local.table.label")}>
      <thead>
        <tr>
          <th scope="col" aria-label={t("local.table.standing")} />
          <th scope="col">{t("local.table.pilot")}</th>
          <th scope="col">{t("local.table.tag")}</th>
          <th scope="col" className={styles.number}>
            {t("local.table.record")}
          </th>
          <th scope="col" className={styles.number}>
            {t("local.table.recent")}
          </th>
          <th scope="col" aria-label={t("local.table.reasons")} />
        </tr>
      </thead>
      <tbody>{others.map(row)}</tbody>
      {friends.length > 0 && (
        <tbody>
          <tr>
            <td className={bar("friendly")} />
            <td colSpan={COLUMNS_AFTER_BAR}>
              <button
                type="button"
                className={styles.friends}
                aria-expanded={friendsShown}
                onClick={() => {
                  setFriendsShown(!friendsShown);
                }}
              >
                {t("local.table.friends", { count: friends.length })}
              </button>
            </td>
          </tr>
          {friendsShown && friends.map(row)}
        </tbody>
      )}
    </table>
  );
}
