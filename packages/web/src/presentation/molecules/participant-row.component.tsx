import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { IntelHullEvidence } from "../../application/intel-hull-evidence.usecase";
import { characterPortraitUrl, shipImageUrl } from "../../domain/portrait-url.service";
import type { PilotInShip, PreviousHullSighting, ReportShip } from "../../domain/report.value";
import { shipClass } from "../../domain/ship-class.service";
import { Age } from "../atoms/age.component";
import { PilotName } from "../atoms/pilot-name.component";
import { ReportImage } from "../atoms/report-image.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import { Text } from "../atoms/text.component";
import { ZkillLink } from "../atoms/zkill-link.component";
import styles from "./participant-row.module.scss";

interface ParticipantRowProps {
  /** `enemy`: seen in a kill. `intel`: an enemy told by intel chat. */
  tone: "enemy" | "intel" | "friend";
  /** Null when only the ship is known (intel). */
  pilot: PilotInShip | null;
  ship: ReportShip;
  previousHull?: (PreviousHullSighting & { readonly systemName: string | undefined }) | undefined;
  historicalHull?: IntelHullEvidence | undefined;
  /** How many of the ship, for a row without a pilot. */
  count?: number;
  /** After the pilot: a word about the row. */
  label?: ReactNode;
  /** At the row's end: where it is from, and when. */
  end?: ReactNode;
}

/**
 * One who was in a kill or a sighting, all in the same columns: the pictures of ship and pilot,
 * ship, pilot, then what and when. What is not known keeps its place.
 */
export function ParticipantRow({
  tone,
  pilot,
  ship,
  previousHull,
  historicalHull,
  count = 1,
  label,
  end,
}: ParticipantRowProps) {
  const { t, i18n } = useTranslation();
  const name = pilot?.name ?? t("report.unknownPilot");
  const shipName = ship.shipName ?? t("report.unknownShip");
  const groups = [pilot?.corporationName, pilot?.allianceName].filter((n) => !!n);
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
    <li className={`${styles.row ?? ""} ${styles[tone] ?? ""}`}>
      <span className={styles.pictures}>
        <ReportImage
          small
          src={ship.shipTypeId === null ? null : shipImageUrl(ship.shipTypeId, 32)}
          label={ship.shipName ?? "?"}
          alt=""
        />
        <ReportImage
          small
          src={pilot?.characterId ? characterPortraitUrl(pilot.characterId, 32) : null}
          label={pilot?.name ?? "?"}
          alt=""
        />
      </span>
      <span className={styles.ship} title={priorTitle ?? historyTitle ?? shipName}>
        <ShipClassIcon shipClass={shipClass(ship.shipGroupId, ship.shipTypeId)} />
        <Text
          as="span"
          size="medium"
          strong
          oneLine
          tone={ship.shipName === null ? "muted" : "normal"}
        >
          {history !== null ? (
            <>
              {t("report.historicalHull", { ship: history.ship, share: history.share })}{" "}
              {t("report.historicalHullSupport", {
                matching: history.matching,
                total: history.total,
              })}
            </>
          ) : prior === null ? (
            <ZkillLink kind="ship" id={ship.shipTypeId} name={shipName}>
              {count > 1 ? t("report.shipCount", { ship: shipName, count }) : shipName}
            </ZkillLink>
          ) : (
            <>
              <span>{t("report.estimatedHull", { ship: prior.ship })}</span>{" "}
              <Age
                at={prior.at}
                format={(age) =>
                  t(
                    prior.place === ""
                      ? "report.previousHullAge"
                      : "report.previousHullAgeInSystem",
                    { place: prior.place, age },
                  )
                }
              />
            </>
          )}
        </Text>
      </span>
      <span className={styles.who} title={[name, ...groups].join(" · ")}>
        {/* With nobody to name, the word about the row takes the pilot's place. */}
        {(pilot !== null || !label) && (
          <Text as="span" size="medium" tone={pilot?.name ? "normal" : "muted"}>
            <PilotName
              name={pilot?.name ?? null}
              characterId={pilot?.characterId}
              who={pilot}
              fallback={t("report.unknownPilot")}
            />
          </Text>
        )}
        {label}
      </span>
      {end && <span className={styles.end}>{end}</span>}
    </li>
  );
}
