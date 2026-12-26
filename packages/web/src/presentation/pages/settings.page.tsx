import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import {
  ALERT_JUMPS_CHOICES,
  REPORT_MINUTES_CHOICES,
  SUPPORTED_LOCALES,
  THEMES,
  WATCH_RANGE_MAX,
  WATCH_RANGE_MIN,
  type SettingsDto,
  type SettingsLocale,
} from "@yomawari/shared/settings";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import termsCopy from "../../locales/en/terms.json";
import { Button, LinkButton } from "../atoms/button.component";
import { Select } from "../atoms/field.component";
import { Heading } from "../atoms/heading.component";
import { IconButton } from "../atoms/icon-button.component";
import { ItemButton } from "../atoms/item-button.component";
import { Loading } from "../atoms/loading.component";
import { Text } from "../atoms/text.component";
import { VolumeSlider } from "../atoms/volume-slider.component";
import { useAlertVolume } from "../hooks/use-alert-volume.hook";
import { activeSession, sessionKey } from "../hooks/use-auth.hook";
import { useClickBeside } from "../hooks/use-click-beside.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useSettings } from "../hooks/use-settings.hook";
import {
  IntelChannelList,
  type IntelChannelError,
} from "../molecules/intel-channel-list.component";
import { TermsDialog } from "../organisms/terms-dialog.component";
import { DeleteSavedData } from "../organisms/delete-saved-data.component";
import { IntelLogSettings } from "../organisms/intel-log-settings.component";
import { useAnalytics, useAnalyticsChoice } from "../providers/analytics.provider";
import { useAlertTools } from "../providers/alerts.provider";
import { useAuth } from "../providers/auth-api.provider";
import { useIntelLogs } from "../providers/intel-logs.provider";
import frame from "../molecules/dialog-frame.module.scss";
import styles from "./settings.module.scss";

const WATCH_RANGES = Array.from(
  { length: WATCH_RANGE_MAX - WATCH_RANGE_MIN + 1 },
  (_, index) => WATCH_RANGE_MIN + index,
);

function isSettingsLocale(value: string): value is SettingsLocale {
  return SUPPORTED_LOCALES.some((locale) => locale === value);
}

const CATEGORIES = ["general", "intel", "reports", "alerts"] as const;
type Category = (typeof CATEGORIES)[number];

interface SettingsFieldsProps {
  /** The category shown; the others' fields are hidden but kept. */
  readonly category: Category;
  readonly settings: SettingsDto;
  /** Every change is saved at once. */
  readonly onChange: (fields: Partial<SettingsDto>) => void;
}

function SettingsFields({ category, settings, onChange }: SettingsFieldsProps) {
  const { t } = useTranslation();
  const watchRangeId = useId();
  const watchRangeHelpId = useId();
  const reportMinutesId = useId();
  const reportMinutesHelpId = useId();
  const alertJumpsId = useId();
  const alertJumpsHelpId = useId();
  const alertSoundId = useId();
  const alertSoundHelpId = useId();
  const analyticsId = useId();
  const analyticsHelpId = useId();
  const analytics = useAnalytics();
  const analyticsChoice = useAnalyticsChoice();
  const localeId = useId();
  const localeHelpId = useId();
  const themeId = useId();
  const themeHelpId = useId();
  const { sound } = useAlertTools();
  const volume = useAlertVolume(sound);
  const [channelDraft, setChannelDraft] = useState("");
  const [channelError, setChannelError] = useState<IntelChannelError | null>(null);
  // An old folder's results must not remain selectable while listing the new folder.
  const { channelNames, folder } = useIntelLogs();
  const [discovery, setDiscovery] = useState<{
    readonly source: typeof channelNames;
    readonly names: readonly string[] | null;
  } | null>(null);
  const found = discovery?.source === channelNames ? discovery.names : null;
  useEffect(() => {
    let current = true;
    void channelNames().then((names) => {
      if (current) setDiscovery({ source: channelNames, names });
    });
    return () => {
      current = false;
    };
  }, [channelNames]);

  return (
    <div className={styles.fields}>
      {/* Read by the dialog: a click beside it must not throw a half-typed name away. */}
      <div hidden={category !== "intel"} data-unsaved={channelDraft !== "" || undefined}>
        <IntelChannelList
          channels={settings.intelChannels}
          draft={channelDraft}
          error={channelError}
          found={found}
          guided={folder !== null}
          onDraftChange={setChannelDraft}
          onErrorChange={setChannelError}
          onChange={(intelChannels) => {
            onChange({ intelChannels });
          }}
        />
      </div>

      <div className={styles.group} hidden={category !== "reports"}>
        <div className={styles.field}>
          <Text as="label" strong htmlFor={watchRangeId}>
            {t("settings.watchRange.label")}
          </Text>
          <Text id={watchRangeHelpId} size="medium" tone="muted">
            {t("settings.watchRange.help")}
          </Text>
          <div className={styles.select}>
            <Select
              id={watchRangeId}
              value={settings.watchRange}
              aria-describedby={watchRangeHelpId}
              onChange={(event) => {
                onChange({ watchRange: Number(event.target.value) });
              }}
            >
              {WATCH_RANGES.map((jumps) => (
                <option key={jumps} value={jumps}>
                  {t("settings.watchRange.option", { count: jumps })}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className={styles.field}>
          <Text as="label" strong htmlFor={reportMinutesId}>
            {t("settings.reportMinutes.label")}
          </Text>
          <Text id={reportMinutesHelpId} size="medium" tone="muted">
            {t("settings.reportMinutes.help")}
          </Text>
          <div className={styles.select}>
            <Select
              id={reportMinutesId}
              value={settings.reportMinutes}
              aria-describedby={reportMinutesHelpId}
              onChange={(event) => {
                const chosen = REPORT_MINUTES_CHOICES.find(
                  (minutes) => String(minutes) === event.target.value,
                );
                if (chosen !== undefined) {
                  onChange({ reportMinutes: chosen });
                }
              }}
            >
              {REPORT_MINUTES_CHOICES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {t("settings.reportMinutes.option", { count: minutes })}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      <div className={styles.group} hidden={category !== "alerts"}>
        <div className={styles.field}>
          <Text as="label" strong htmlFor={alertJumpsId}>
            {t("settings.alertJumps.label")}
          </Text>
          <Text id={alertJumpsHelpId} size="medium" tone="muted">
            {t("settings.alertJumps.help")}
          </Text>
          <div className={styles.select}>
            <Select
              id={alertJumpsId}
              value={settings.alertJumps}
              aria-describedby={alertJumpsHelpId}
              onChange={(event) => {
                const chosen = ALERT_JUMPS_CHOICES.find(
                  (jumps) => String(jumps) === event.target.value,
                );
                if (chosen !== undefined) {
                  onChange({ alertJumps: chosen });
                }
              }}
            >
              {ALERT_JUMPS_CHOICES.map((jumps) => (
                <option key={jumps} value={jumps}>
                  {t("settings.alertJumps.option", { count: jumps })}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className={styles.field}>
          <div className={styles.check}>
            <input
              id={alertSoundId}
              type="checkbox"
              checked={settings.alertSound}
              aria-describedby={alertSoundHelpId}
              onChange={(event) => {
                onChange({ alertSound: event.target.checked });
              }}
            />
            <Text as="label" strong htmlFor={alertSoundId}>
              {t("settings.alertSound.label")}
            </Text>
          </div>
          <Text id={alertSoundHelpId} size="medium" tone="muted">
            {t("settings.alertSound.help")}
          </Text>
        </div>

        <div className={styles.field}>
          <Text strong>{t("alert.volume")}</Text>
          <Text size="medium" tone="muted">
            {t("settings.alertVolume.help")}
          </Text>
          <VolumeSlider
            label={t("alert.volume")}
            min={5}
            value={volume}
            onChange={(value) => {
              sound.setVolume(value);
            }}
            onChosen={() => {
              sound.tryOut();
            }}
          />
        </div>
      </div>

      <div className={styles.group} hidden={category !== "general"}>
        <div className={styles.field}>
          <Text as="label" strong htmlFor={localeId}>
            {t("settings.locale.label")}
          </Text>
          <Text id={localeHelpId} size="medium" tone="muted">
            {t("settings.locale.help")}
          </Text>
          <div className={styles.select}>
            <Select
              id={localeId}
              value={settings.locale}
              aria-describedby={localeHelpId}
              onChange={(event) => {
                if (isSettingsLocale(event.target.value)) {
                  onChange({ locale: event.target.value });
                }
              }}
            >
              {SUPPORTED_LOCALES.map((code) => (
                <option key={code} value={code}>
                  {t(`settings.locale.options.${code}`)}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className={styles.field}>
          <Text as="label" strong htmlFor={themeId}>
            {t("settings.theme.label")}
          </Text>
          <Text id={themeHelpId} size="medium" tone="muted">
            {t("settings.theme.help")}
          </Text>
          <div className={styles.select}>
            <Select
              id={themeId}
              value={settings.theme}
              aria-describedby={themeHelpId}
              onChange={(event) => {
                const chosen = THEMES.find((name) => name === event.target.value);
                if (chosen !== undefined) {
                  onChange({ theme: chosen });
                }
              }}
            >
              {THEMES.map((name) => (
                <option key={name} value={name}>
                  {t(`settings.theme.options.${name}`)}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {analytics !== null && (
          <div className={styles.field}>
            <div className={styles.check}>
              <input
                id={analyticsId}
                type="checkbox"
                checked={analyticsChoice === "allowed"}
                aria-describedby={analyticsHelpId}
                onChange={(event) => {
                  analytics.choose(event.target.checked ? "allowed" : "refused");
                }}
              />
              <Text as="label" strong htmlFor={analyticsId}>
                {t("analytics.title")}
              </Text>
            </div>
            <Text id={analyticsHelpId} size="medium" tone="muted">
              {t("analytics.help")}
            </Text>
          </div>
        )}
      </div>
    </div>
  );
}

/** The dialog's inside, mounted only while it is open: it reads the settings each time. */
function SettingsContent({
  loginAvailable,
  onDeleted,
}: {
  readonly loginAvailable: boolean;
  /** Missing where the saved data cannot be deleted. */
  readonly onDeleted?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const { state, saved, reload, change } = useSettings();
  const [category, setCategory] = useState<Category>("intel");
  const [readingTerms, setReadingTerms] = useState(false);

  if (state.status !== "ok") {
    return (
      <div className={styles.content}>
        {state.status === "loading" && <Loading label={t("settings.loading")} />}

        {state.status === "unauthorized" && (
          <>
            <Text>{t("settings.unauthorized")}</Text>
            {loginAvailable && <LinkButton href={AUTH_LOGIN_PATH}>{t("auth.logIn")}</LinkButton>}
          </>
        )}

        {state.status === "failed" && (
          <>
            <Text role="alert" tone="danger">
              {t("settings.failed")}
            </Text>
            <Button onClick={reload}>{t("settings.retry")}</Button>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <div className={styles.body}>
        <nav className={styles.categories} aria-label={t("settings.categories.label")}>
          {CATEGORIES.map((name) => (
            <ItemButton
              key={name}
              aria-current={category === name}
              onClick={() => {
                setCategory(name);
              }}
            >
              {t(`settings.categories.${name}`)}
            </ItemButton>
          ))}
        </nav>
        <div className={styles.content}>
          {/* The folder is this browser's, not a saved setting. */}
          <div hidden={category !== "intel"}>
            <IntelLogSettings />
          </div>
          <SettingsFields
            category={category}
            settings={state.value}
            onChange={(fields) => {
              void change(fields);
            }}
          />
          {category === "general" && (
            <div className={styles.actions}>
              <Button
                aria-haspopup="dialog"
                onClick={() => {
                  setReadingTerms(true);
                }}
              >
                {termsCopy.title}
              </Button>
              {/* A page of its own, not a dialog: the address changes, which closes the settings. */}
              <LinkButton href={PAGE_HASH.about}>{t("app.about")}</LinkButton>
            </div>
          )}
          {readingTerms && (
            <TermsDialog
              onClose={() => {
                setReadingTerms(false);
              }}
            />
          )}
          {category === "general" && onDeleted !== undefined && (
            <DeleteSavedData onDeleted={onDeleted} />
          )}
        </div>
      </div>
      <div className={frame.footer}>
        {saved === "failed" ? (
          <Text role="alert" tone="danger">
            {t("settings.saveFailed")}
          </Text>
        ) : (
          <Text role="status" tone={saved === "ok" ? "ok" : "muted"}>
            {t(saved === "ok" ? "settings.saved" : "settings.savedAtOnce")}
          </Text>
        )}
      </div>
    </>
  );
}

interface SettingsPageProps {
  readonly open: boolean;
  /** Asked to close: the close button, Esc or a click beside the dialog. May be called twice. */
  readonly onClose: () => void;
  /** Called after the pilot's saved data was deleted, which also logged out. */
  readonly onDeleted: () => void;
}

/**
 * The logged-in pilot's settings: intel channels, route watch range, how long enemy
 * reports stay, the enemy alerts, the display language and the theme. A modal dialog over the page, open at `#/settings`.
 */
export function SettingsPage({ open, onClose, onDeleted }: SettingsPageProps) {
  const { t } = useTranslation();
  const { state } = useAuth();
  const session = activeSession(state);
  // The server does not delete a member of the opt-in local account of several characters.
  const localAccount =
    state.status === "ok" &&
    (state.value.rosterAvailable === true || state.value.accountSetupAvailable === true);
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const clickBeside = useClickBeside((element) => {
    // Easy to do by accident, so not with a half-typed channel.
    if (element.querySelector("[data-unsaved]") === null) onClose();
  });

  // No cleanup: closing there would send a close event in StrictMode's second run.
  useEffect(() => {
    const element = dialog.current;
    if (element === null || element.open === open) return;
    // The browser moves the focus in, keeps it there, and gives it back on close().
    if (open) element.showModal();
    else element.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className={frame.dialog}
      aria-labelledby={titleId}
      // Esc closes the dialog by itself, and only that asks to close. The close() above sends
      // this event too, but later, at the browser's next frame: by then back or forward may
      // have asked for the dialog again (`open`), or even reopened it (`element.open`).
      onClose={(event) => {
        if (open && !event.currentTarget.open) onClose();
      }}
      {...clickBeside}
    >
      {open && (
        <>
          <div className={frame.header}>
            <Heading as="h2" size="title" id={titleId}>
              {t("settings.title")}
            </Heading>
            <IconButton label={t("settings.close")} onClick={onClose}>
              <X size={18} aria-hidden />
            </IconButton>
          </div>
          <SettingsContent
            key={session === null ? "signed-out" : sessionKey(session)}
            loginAvailable={state.status === "ok" && state.value.loginAvailable}
            onDeleted={localAccount ? undefined : onDeleted}
          />
        </>
      )}
    </dialog>
  );
}
