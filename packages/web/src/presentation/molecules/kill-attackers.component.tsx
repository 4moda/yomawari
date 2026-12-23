import type { SystemKillDto } from "@yomawari/shared/activity";
import { X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { characterPortraitUrl, shipImageUrl } from "../../domain/portrait-url.service";
import { countByClass, shipClass } from "../../domain/ship-class.service";
import { Button } from "../atoms/button.component";
import { Heading } from "../atoms/heading.component";
import { IconButton } from "../atoms/icon-button.component";
import { PilotName } from "../atoms/pilot-name.component";
import { ReportImage } from "../atoms/report-image.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import { Text } from "../atoms/text.component";
import { ZkillLink } from "../atoms/zkill-link.component";
import styles from "./kill-attackers.module.scss";

/** `peek`: open while the mouse is on the summary. `pinned`: open until closed. */
export type AttackersCardState = "closed" | "peek" | "pinned";

interface KillAttackersProps {
  attackers: SystemKillDto["attackers"];
  card: AttackersCardState;
  onCardChange: (card: AttackersCardState) => void;
  /** False while another card is pinned, which this one must not close. */
  canPeek: boolean;
}

/** So that a mouse passing over the list opens nothing. */
const PEEK_DELAY_MS = 200;
const SHOWN_CLASSES = 3;

/**
 * Who did a kill: the ship classes with their numbers, and a card with the people. The card is the
 * browser's own popover: it closes by itself on Esc and on a press elsewhere, and CSS places it
 * beside the button that opened it.
 */
export function KillAttackers({ attackers, card, onCardChange, canPeek }: KillAttackersProps) {
  const { t } = useTranslation();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  const { playerCount: count, friendlyCount, ships } = attackers;
  const caption = (
    <span className={styles.caption}>
      <Text as="span" size="medium" tone="muted">
        {t("system.kills.columns.attackers")}
      </Text>
    </span>
  );
  if (count === 0) {
    return (
      <span className={styles.npcs}>
        {caption}
        <Text as="span" size="medium" tone="muted">
          {t("system.kills.npcs")}
        </Text>
      </span>
    );
  }
  const shipCount = (ship: { readonly shipName: string | null }, n: number) =>
    t("report.shipCount", { ship: ship.shipName ?? t("report.unknownShip"), count: n });
  const classes = countByClass(ships).slice(0, SHOWN_CLASSES);
  const more = count - classes.reduce((sum, { count }) => sum + count, 0);

  return (
    <span className={styles.attackers}>
      <Button
        ref={button}
        variant="quiet"
        popoverTarget={id}
        aria-expanded={card !== "closed"}
        aria-label={t("system.kills.attackersSummary", {
          count,
          ships: ships.map((ship) => shipCount(ship, ship.count)).join(", "),
        })}
        onPointerEnter={(event) => {
          if (event.pointerType !== "mouse" || !canPeek || card !== "closed") return;
          timer.current = setTimeout(() => {
            onCardChange("peek");
            if (button.current) popover.current?.showPopover({ source: button.current });
          }, PEEK_DELAY_MS);
        }}
        onPointerLeave={() => {
          clearTimeout(timer.current);
          if (card === "peek") popover.current?.hidePopover();
        }}
        onClick={(event) => {
          clearTimeout(timer.current);
          // Already open: keep it. Otherwise the browser opens or closes it (`popoverTarget`).
          if (card === "peek") event.preventDefault();
          onCardChange(card === "pinned" ? "closed" : "pinned");
        }}
      >
        <span className={styles.summary}>
          {caption}
          {friendlyCount >= count ? (
            <Text as="span" size="medium" tone="friend">
              {t("report.friends", { count })}
            </Text>
          ) : (
            <>
              {classes.map(({ shipClass, count }) => (
                <span key={shipClass} className={styles.class}>
                  <ShipClassIcon shipClass={shipClass} />
                  <Text as="span" size="medium">
                    ×{count}
                  </Text>
                </span>
              ))}
              {more > 0 && (
                <Text as="span" size="medium" tone="muted">
                  +{more}
                </Text>
              )}
            </>
          )}
        </span>
      </Button>
      <div
        ref={popover}
        id={id}
        popover="auto"
        role="dialog"
        aria-labelledby={`${id}-heading`}
        className={`${styles.card ?? ""} ${card === "pinned" ? (styles.pinned ?? "") : ""}`}
        onToggle={(event) => {
          if (event.newState === "closed") onCardChange("closed");
        }}
        onKeyDown={(event) => {
          // The browser gives the focus back to where it was before a mouse opened the card.
          if (event.key === "Escape") button.current?.focus();
        }}
      >
        {card !== "closed" && (
          <Text as="div" size="medium">
            <div className={styles.header}>
              <Heading as="h3" size="group" id={`${id}-heading`}>
                {t("system.kills.attackers", { count })}
              </Heading>
              {card === "pinned" && (
                <IconButton
                  label={t("system.kills.closeAttackers")}
                  onClick={() => {
                    button.current?.focus();
                    popover.current?.hidePopover();
                  }}
                >
                  <X size={16} aria-hidden="true" />
                </IconButton>
              )}
            </div>
            <AttackerRows attackers={attackers} shipCount={shipCount} />
          </Text>
        )}
      </div>
    </span>
  );
}

/** One row for each listed attacker, the enemies first, then the rest by ship in one line. */
function AttackerRows({
  attackers: { playerCount, ships, pilots },
  shipCount,
}: {
  attackers: SystemKillDto["attackers"];
  shipCount: (ship: { readonly shipName: string | null }, count: number) => string;
}) {
  const { t } = useTranslation();
  const more = playerCount - pilots.length;
  const rest = ships
    .map((ship) => ({
      ship,
      count: ship.count - pilots.filter((pilot) => pilot.shipTypeId === ship.shipTypeId).length,
    }))
    .filter(({ count }) => count > 0);

  return (
    <>
      <ul className={styles.rows}>
        {pilots.map((pilot) => {
          const ship = pilot.shipName ?? t("report.unknownShip");
          return (
            <li key={pilot.characterId} className={styles.row}>
              <ReportImage
                src={pilot.shipTypeId === null ? null : shipImageUrl(pilot.shipTypeId, 64)}
                label={pilot.shipName ?? "?"}
                alt=""
              />
              <ReportImage
                src={
                  pilot.characterId === null ? null : characterPortraitUrl(pilot.characterId, 64)
                }
                label={pilot.name ?? "?"}
                alt=""
              />
              <ShipClassIcon shipClass={shipClass(pilot.shipGroupId, pilot.shipTypeId)} />
              <ZkillLink
                kind="ship"
                id={pilot.shipTypeId}
                name={ship}
                title={ship}
                className={styles.ship}
              >
                {ship}
              </ZkillLink>
              <PilotName
                name={pilot.name}
                characterId={pilot.characterId}
                who={pilot}
                fallback={t("report.unknownPilot")}
              />
              {pilot.friendly && (
                <Text as="span" size="medium" tone="friend">
                  {t("report.friend")}
                </Text>
              )}
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <Text size="small" tone="muted">
          {t("report.moreAttackers", {
            count: more,
            ships: rest.map(({ ship, count }) => shipCount(ship, count)).join(", "),
          })}
        </Text>
      )}
    </>
  );
}
