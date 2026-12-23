import type { SystemKillDto } from "@yomawari/shared/activity";
import { X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { countByClass } from "../../domain/ship-class.service";
import { Button } from "../atoms/button.component";
import { Heading } from "../atoms/heading.component";
import { IconButton } from "../atoms/icon-button.component";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import { Text } from "../atoms/text.component";
import { AttackerList } from "./attacker-list.component";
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
          ships: ships
            .map(({ shipName, count }) =>
              t("report.shipCount", { ship: shipName ?? t("report.unknownShip"), count }),
            )
            .join(", "),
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
          <>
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
            <AttackerList attackers={{ ...attackers, count }} full />
          </>
        )}
      </div>
    </span>
  );
}
