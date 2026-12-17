import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CLOSE_JUMPS } from "../../domain/enemy-alert.service";
import { reportRows, unlisted } from "../../domain/report-rows.service";
import { Age } from "../atoms/age.component";
import { PilotName } from "../atoms/pilot-name.component";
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
  readonly contactsMissing: boolean;
  readonly onOpen: (systemId: number) => void;
  readonly onDismiss: (id: number) => void;
}

function AlertCard({ alert, system, jumps, contactsMissing, onOpen, onDismiss }: AlertCardProps) {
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

  return (
    <li
      ref={card}
      className={styles.card}
      data-close={jumps !== null && jumps <= CLOSE_JUMPS}
      data-fading={fading}
    >
      <button
        type="button"
        className={styles.body}
        onClick={() => {
          onOpen(systemId);
          onDismiss(id);
        }}
      >
        <span className={styles.title}>
          <strong>{system}</strong>
          {jumps !== null && <span>{t("alert.jumps", { count: jumps })}</span>}
        </span>
        {shown.map((row, index) =>
          row.kind === "pilot" ? (
            <span key={index} className={styles.pilot}>
              <PilotName
                name={row.pilot.name}
                who={row.pilot}
                fallback={t("report.unknownPilot")}
                linked={false}
              />{" "}
              <span>{t("alert.ship", { ship: row.pilot.shipName ?? unknownShip })}</span>
            </span>
          ) : (
            <span key={index}>
              {t("report.shipCount", {
                ship: row.ship.shipName ?? unknownShip,
                count: row.count,
              })}
            </span>
          ),
        )}
        {more > 0 && <span>{t("report.more", { count: more })}</span>}
        {shown.length === 0 && more === 0 && <span>{t("report.numberUnknown")}</span>}
        {contactsMissing && <span>{t("alert.mayBeFriend")}</span>}
        <span className={styles.source}>
          <span>{t(source === "intel" ? "report.intelTag" : "feed.kind.killmail")}</span>
          {notVisible && <span>{t("report.notVisible")}</span>}
          <Age at={at} />
        </span>
      </button>
      <button
        type="button"
        className={styles.close}
        aria-label={t("notice.dismiss")}
        onClick={() => {
          onDismiss(id);
        }}
      >
        ×
      </button>
    </li>
  );
}

interface AlertStackProps {
  readonly alerts: readonly EnemyAlert[];
  /** Every system by id; null while the universe file is not there. */
  readonly systems: ReadonlyMap<number, { readonly name: string }> | null;
  /** Jumps from where the character is now. */
  readonly distances: ReadonlyMap<number, number> | null;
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
              contactsMissing={contactsMissing}
              onOpen={onOpen}
              onDismiss={onDismiss}
            />
          ))}
        </ul>
      )}
      {hidden > 0 && <p className={styles.more}>{t("alert.more", { count: hidden })}</p>}
    </section>
  );
}
