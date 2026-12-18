import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { IntelHullEvidence } from "../../application/intel-hull-evidence.usecase";
import { characterPortraitUrl, shipImageUrl } from "../../domain/portrait-url.service";
import type { PreviousHullSighting, ReportPilot, ReportShip } from "../../domain/report.value";
import { shipClass } from "../../domain/ship-class.service";
import { Age } from "../atoms/age.component";
import { PilotName } from "../atoms/pilot-name.component";
import { ReportImage } from "../atoms/report-image.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import { ZkillLink } from "../atoms/zkill-link.component";
import styles from "./participant-row.module.scss";

interface ParticipantRowProps {
  /** Null when only the ship is known (intel). */
  pilot: ReportPilot | null;
  ship: ReportShip;
  previousHull?: (PreviousHullSighting & { readonly systemName: string | undefined }) | undefined;
  historicalHull?: IntelHullEvidence | undefined;
  /** How many of the ship, for a row without a pilot. */
  count?: number;
  /** Before the portrait: "by". */
  lead?: ReactNode;
  /** After the pilot: a word about the row. */
  label?: ReactNode;
  /** "Kill", "Loss" or "Intel", at the row's end before the age. */
  mark?: ReactNode;
  age?: ReactNode;
  /** After the ship's name: the pod. */
  pod?: ReactNode;
  /** The kill the ship was lost in, which its picture then links to. */
  killmailId?: number;
  /** Where the pilot has no name: by default "Unknown pilot". */
  noName?: string;
  className?: string | undefined;
}

/**
 * One who was in a kill or a sighting, the victim too, all in the same columns: portrait, ship
 * picture, ship, pilot, then what and when. What is not known keeps its place.
 */
export function ParticipantRow({
  pilot,
  ship,
  previousHull,
  historicalHull,
  count = 1,
  lead,
  label,
  mark,
  age,
  pod,
  killmailId,
  noName,
  className,
}: ParticipantRowProps) {
  const { t, i18n } = useTranslation();
  const name = pilot?.name ?? noName ?? t("report.unknownPilot");
  const shipName = ship.shipName ?? t("report.unknownShip");
  const groups = [pilot?.corporationName, pilot?.allianceName].filter((n) => !!n);
  const unknown = styles.unknown ?? "";
  const unknownHull =
    ship.shipName === null && ship.shipTypeId === null && ship.shipGroupId === null;
  const prior =
    previousHull !== undefined && unknownHull
      ? {
          ship: previousHull.shipName,
          at: previousHull.at,
          place: previousHull.systemName ?? "",
          time: new Intl.DateTimeFormat(i18n.language, {
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
            timeZone: "UTC",
          }).format(new Date(previousHull.reportedAtUtc)),
        }
      : null;
  const priorTitle =
    prior === null
      ? null
      : t(
          prior.place === "" ? "report.estimatedHullTitle" : "report.estimatedHullTitleInSystem",
          prior,
        );
  const history =
    historicalHull !== undefined && prior === null && unknownHull
      ? {
          ship: historicalHull.shipName,
          share: new Intl.NumberFormat(i18n.language, { style: "percent" }).format(
            historicalHull.percent / 100,
          ),
          sampleContext: t(
            historicalHull.context === "single-attacker"
              ? "report.oneAttackerSamples"
              : "report.multiAttackerSamples",
          ),
          matching: historicalHull.matchingSamples,
          total: historicalHull.samples,
          minutes: historicalHull.windowMinutes,
        }
      : null;
  const historyTitle = history === null ? null : t("report.historicalHullTitle", history);

  return (
    <li className={`${styles.row ?? ""} ${className ?? ""}`}>
      <span className={styles.lead}>{lead}</span>
      <span className={styles.portrait}>
        <ReportImage
          src={pilot?.characterId ? characterPortraitUrl(pilot.characterId, 32) : null}
          label={pilot?.name ?? "?"}
          alt=""
        />
      </span>
      <ZkillLink kind="kill" id={killmailId} className={styles.picture} mouseOnly>
        <ReportImage
          src={ship.shipTypeId === null ? null : shipImageUrl(ship.shipTypeId, 32)}
          label={ship.shipName ?? "?"}
          alt=""
        />
      </ZkillLink>
      <span
        className={`${styles.ship ?? ""} ${ship.shipName === null ? unknown : ""}`}
        title={priorTitle ?? historyTitle ?? shipName}
      >
        <ShipClassIcon shipClass={shipClass(ship.shipGroupId, ship.shipTypeId)} />
        {history !== null ? (
          <span className={styles["ship-name"]}>
            {t("report.historicalHull", { ship: history.ship, share: history.share })}{" "}
            {t("report.historicalHullSupport", {
              matching: history.matching,
              total: history.total,
            })}
          </span>
        ) : prior === null ? (
          <ZkillLink
            kind="ship"
            id={ship.shipTypeId}
            name={shipName}
            className={styles["ship-name"]}
          >
            {count > 1 ? t("report.shipCount", { ship: shipName, count }) : shipName}
          </ZkillLink>
        ) : (
          <span className={styles["ship-name"]}>
            {t("report.estimatedHull", { ship: prior.ship })}{" "}
            <Age
              at={prior.at}
              format={(age) =>
                t(
                  prior.place === "" ? "report.previousHullAge" : "report.previousHullAgeInSystem",
                  { place: prior.place, age },
                )
              }
            />
          </span>
        )}
        {pod}
      </span>
      <span className={styles.who} title={[name, ...groups].join(" · ")}>
        {pilot === null && label ? (
          // With nobody to name, the word about the row takes the pilot's place, to be read whole.
          <span className={styles.alone}>{label}</span>
        ) : (
          <>
            <PilotName
              name={pilot?.name ?? null}
              characterId={pilot?.characterId}
              who={pilot}
              fallback={noName ?? t("report.unknownPilot")}
              nameClassName={`${styles.name ?? ""} ${pilot?.name ? "" : unknown}`}
            />
            {label}
          </>
        )}
      </span>
      <span className={styles.tail}>
        <span>{mark}</span>
        <span>{age}</span>
      </span>
    </li>
  );
}
