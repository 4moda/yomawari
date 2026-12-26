import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CLOSE_JUMPS } from "../../domain/enemy-alert.service";
import type { NearPilot } from "../../domain/nearest-pilot.service";
import { reportRows, unlisted } from "../../domain/report-rows.service";
import { Age } from "../atoms/age.component";
import { IconButton } from "../atoms/icon-button.component";
import { JumpCount } from "../atoms/jump-count.component";
import { PilotName } from "../atoms/pilot-name.component";
import { Text } from "../atoms/text.component";
import type { EnemyAlert } from "../hooks/use-enemy-alerts.hook";
import styles from "./alert-stack.module.scss";

/** How long a card is in sight before it fades, and how long the fading takes. */
export const ALERT_SHOWN_MS = 30_000;
export const ALERT_FADE_MS = 1_000;
/** More cards than this are only counted. */
const CARDS_MAX = 3;
/** Lines of pilots and ships on a card; more are only counted. */
const ROWS_MAX = 3;

interface AlertCardProps {
  readonly alert: EnemyAlert;
  readonly system: string;
  readonly jumps: number | null;
  readonly near: readonly NearPilot[];
  readonly contactsMissing: boolean;
  readonly onOpen: (systemId: number) => void;
  readonly onDismiss: (id: number) => void;
}

function AlertCard({
  alert,
  system,
  jumps,
  near,
  contactsMissing,
  onOpen,
  onDismiss,
}: AlertCardProps) {
  const { t } = useTranslation();
  const { id, systemId, source, side, at, notVisible } = alert;
  const card = useRef<HTMLLIElement>(null);
  const [fading, setFading] = useState(false);

  // The time runs only while the card can be seen: what was heard from behind the game is still
  // there on coming back.
  useEffect(() => {
    const view = card.current?.ownerDocument ?? document;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const run = () => {
      timers.forEach(clearTimeout);
      setFading(false);
      if (view.hidden) return;
      timers.push(
        setTimeout(() => {
          setFading(true);
        }, ALERT_SHOWN_MS),
        setTimeout(() => {
          onDismiss(id);
        }, ALERT_SHOWN_MS + ALERT_FADE_MS),
      );
    };
    run();
    view.addEventListener("visibilitychange", run);
    return () => {
      timers.forEach(clearTimeout);
      view.removeEventListener("visibilitychange", run);
    };
  }, [id, onDismiss]);

  const rows = reportRows(side);
  const shown = rows.slice(0, ROWS_MAX);
  const more = unlisted(side, shown, source === "intel");
  const unknownShip = t("report.unknownShip");
  const tone = jumps !== null && jumps <= CLOSE_JUMPS ? "close" : "far";

  return (
    <li ref={card} className={`${styles.card ?? ""} ${styles[tone] ?? ""}`} data-fading={fading}>
      <button
        type="button"
        className={styles.body}
        onClick={() => {
          onOpen(systemId);
          onDismiss(id);
        }}
      >
        <JumpCount jumps={jumps} tone={tone} />{" "}
        <span className={styles.what}>
          <Text as="span" size="large" strong>
            {system}
          </Text>
          {near.length > 0 && (
            <Text as="span" size="small">
              <span className={styles.near}>
                {near.slice(0, ROWS_MAX).map(({ characterId, name, jumps: count }) => (
                  <span key={characterId}>{t("alert.near", { name, count })}</span>
                ))}
                {near.length > ROWS_MAX && (
                  <span>{t("report.more", { count: near.length - ROWS_MAX })}</span>
                )}
              </span>
            </Text>
          )}
          {shown.map((row, index) =>
            row.kind === "pilot" ? (
              <Text as="span" key={index}>
                <span className={styles.pilot}>
                  <PilotName
                    name={row.pilot.name}
                    who={row.pilot}
                    fallback={t("report.unknownPilot")}
                    linked={false}
                  />{" "}
                  <span>{t("alert.ship", { ship: row.pilot.shipName ?? unknownShip })}</span>
                </span>
              </Text>
            ) : (
              <Text as="span" key={index}>
                {t("report.shipCount", {
                  ship: row.ship.shipName ?? unknownShip,
                  count: row.count,
                })}
              </Text>
            ),
          )}
          {more > 0 && <Text as="span">{t("report.more", { count: more })}</Text>}
          {shown.length === 0 && more === 0 && <Text as="span">{t("report.numberUnknown")}</Text>}
          {contactsMissing && <Text as="span">{t("alert.mayBeFriend")}</Text>}
          <Text as="span" size="small">
            <span className={styles.source}>
              <span>{t(source === "intel" ? "report.intelTag" : "feed.kind.killmail")}</span>
              {notVisible && <span>{t("report.notVisible")}</span>}
              <Age at={at} />
            </span>
          </Text>
        </span>
      </button>
      <IconButton
        label={t("notice.dismiss")}
        onClick={() => {
          onDismiss(id);
        }}
      >
        <X size={16} aria-hidden="true" />
      </IconButton>
    </li>
  );
}

interface AlertStackProps {
  readonly alerts: readonly EnemyAlert[];
  /** Every system by id; null while the universe file is not there. */
  readonly systems: ReadonlyMap<number, { readonly name: string }> | null;
  /** Jumps from where the character (the nearest of several) is now. */
  readonly distances: ReadonlyMap<number, number> | null;
  /** Which of several characters are near a system, the nearest first. */
  readonly nearTo?: ((systemId: number) => readonly NearPilot[]) | undefined;
  /** The contacts could not be read: who is named may be a friend. */
  readonly contactsMissing?: boolean;
  /** A card was clicked. */
  readonly onOpen: (systemId: number) => void;
  readonly onDismiss: (id: number) => void;
}

/**
 * The newest enemy alerts, one card a system. It uses no window or document of its own, so it can
 * also be drawn into the feed's window.
 */
export function AlertStack({
  alerts,
  systems,
  distances,
  nearTo,
  contactsMissing = false,
  onOpen,
  onDismiss,
}: AlertStackProps) {
  const { t } = useTranslation();
  const hidden = alerts.length - CARDS_MAX;

  return (
    <section className={styles.stack} aria-label={t("alert.label")} aria-live="polite">
      {alerts.length > 0 && (
        <ul className={styles.list}>
          {alerts.slice(0, CARDS_MAX).map((alert) => (
            <AlertCard
              key={alert.id}
              alert={alert}
              system={systems?.get(alert.systemId)?.name ?? ""}
              jumps={distances?.get(alert.systemId) ?? null}
              near={nearTo?.(alert.systemId) ?? []}
              contactsMissing={contactsMissing}
              onOpen={onOpen}
              onDismiss={onDismiss}
            />
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <div className={styles.more}>
          <Text size="small" tone="muted">
            {t("alert.more", { count: hidden })}
          </Text>
        </div>
      )}
    </section>
  );
}
