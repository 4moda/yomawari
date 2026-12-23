import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import {
  ALERT_JUMPS_CHOICES,
  REPORT_MINUTES_CHOICES,
  SUPPORTED_LOCALES,
  WATCH_RANGE_MAX,
  WATCH_RANGE_MIN,
  type AlertJumps,
  type ReportMinutes,
  type SettingsDto,
  type SettingsLocale,
} from "@yomawari/shared/settings";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import termsCopy from "../../locales/en/terms.json";
import { activeSession, sessionKey } from "../hooks/use-auth.hook";
import { useClickBeside } from "../hooks/use-click-beside.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useSettings, type SettingsSaveState } from "../hooks/use-settings.hook";
import {
  IntelChannelList,
  validateIntelChannel,
  type IntelChannelError,
} from "../molecules/intel-channel-list.component";
import { TermsDialog } from "../organisms/terms-dialog.component";
import { DeleteSavedData } from "../organisms/delete-saved-data.component";
import { IntelLogSettings } from "../organisms/intel-log-settings.component";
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

const CATEGORIES = ["intel", "reports", "alerts", "general"] as const;
type Category = (typeof CATEGORIES)[number];

interface SettingsFormProps {
  /** The category shown; the others' fields are hidden but kept. */
  readonly category: Category;
  readonly onShowCategory: (category: Category) => void;
  readonly initial: SettingsDto;
  readonly saveState: SettingsSaveState;
  readonly onSave: (next: SettingsDto) => Promise<SettingsDto | null>;
  readonly onEdit: () => void;
}

function SettingsForm({
  category,
  onShowCategory,
  initial,
  saveState,
  onSave,
  onEdit,
}: SettingsFormProps) {
  const { t } = useTranslation();
  const watchRangeId = useId();
  const watchRangeHelpId = useId();
  const reportMinutesId = useId();
  const reportMinutesHelpId = useId();
  const alertJumpsId = useId();
  const alertJumpsHelpId = useId();
  const alertSoundId = useId();
  const alertSoundHelpId = useId();
  const localeId = useId();
  const localeHelpId = useId();
  const channelInputRef = useRef<HTMLInputElement>(null);
  const [intelChannels, setIntelChannels] = useState<readonly string[]>(initial.intelChannels);
  const [channelDraft, setChannelDraft] = useState("");
  const [channelError, setChannelError] = useState<IntelChannelError | null>(null);
  const [watchRange, setWatchRange] = useState<number>(initial.watchRange);
  const [locale, setLocale] = useState<SettingsLocale>(initial.locale);
  const [reportMinutes, setReportMinutes] = useState<ReportMinutes>(initial.reportMinutes);
  const [alertJumps, setAlertJumps] = useState<AlertJumps>(initial.alertJumps);
  const [alertSound, setAlertSound] = useState(initial.alertSound);
  const saving = saveState === "saving";
  const unsaved =
    channelDraft !== "" ||
    JSON.stringify([intelChannels, watchRange, locale, reportMinutes, alertJumps, alertSound]) !==
      JSON.stringify([
        initial.intelChannels,
        initial.watchRange,
        initial.locale,
        initial.reportMinutes,
        initial.alertJumps,
        initial.alertSound,
      ]);
  // An old folder's results must not remain selectable while listing the new folder.
  const { channelNames } = useIntelLogs();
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
    <form
      className={styles.form}
      // Read by the dialog: a click beside it must not throw these edits away.
      data-unsaved={unsaved || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (saving) return;
        let nextChannels = intelChannels;
        if (channelDraft !== "") {
          // Validate pending input so typed channels are not silently dropped on Save.
          const problem = validateIntelChannel(channelDraft, intelChannels);
          if (problem !== null) {
            // Shown first: a hidden input cannot take the focus.
            flushSync(() => {
              onShowCategory("intel");
              setChannelError(problem);
            });
            channelInputRef.current?.focus();
            return;
          }
          nextChannels = [...intelChannels, channelDraft.trim()];
          setIntelChannels(nextChannels);
          setChannelDraft("");
          setChannelError(null);
        } else if (channelError !== null) {
          setChannelError(null);
        }
        const next = {
          intelChannels: nextChannels,
          watchRange,
          locale,
          reportMinutes,
          alertJumps,
          alertSound,
        };
        void onSave(next).then((saved) => {
          if (saved !== null) {
            setIntelChannels(saved.intelChannels);
            setWatchRange(saved.watchRange);
            setLocale(saved.locale);
            setReportMinutes(saved.reportMinutes);
            setAlertJumps(saved.alertJumps);
            setAlertSound(saved.alertSound);
          }
        });
      }}
    >
      <div hidden={category !== "intel"}>
        <IntelChannelList
          channels={intelChannels}
          draft={channelDraft}
          error={channelError}
          disabled={saving}
          inputRef={channelInputRef}
          found={found}
          onDraftChange={(nextDraft) => {
            setChannelDraft(nextDraft);
            onEdit();
          }}
          onErrorChange={setChannelError}
          onChange={(next) => {
            setIntelChannels(next);
            onEdit();
          }}
        />
      </div>

      <div className={styles.group} hidden={category !== "reports"}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={watchRangeId}>
            {t("settings.watchRange.label")}
          </label>
          <p id={watchRangeHelpId} className={styles.help}>
            {t("settings.watchRange.help")}
          </p>
          <select
            id={watchRangeId}
            className={styles.select}
            value={watchRange}
            disabled={saving}
            aria-describedby={watchRangeHelpId}
            onChange={(event) => {
              setWatchRange(Number(event.target.value));
              onEdit();
            }}
          >
            {WATCH_RANGES.map((jumps) => (
              <option key={jumps} value={jumps}>
                {t("settings.watchRange.option", { count: jumps })}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor={reportMinutesId}>
            {t("settings.reportMinutes.label")}
          </label>
          <p id={reportMinutesHelpId} className={styles.help}>
            {t("settings.reportMinutes.help")}
          </p>
          <select
            id={reportMinutesId}
            className={styles.select}
            value={reportMinutes}
            disabled={saving}
            aria-describedby={reportMinutesHelpId}
            onChange={(event) => {
              const chosen = REPORT_MINUTES_CHOICES.find(
                (minutes) => String(minutes) === event.target.value,
              );
              if (chosen !== undefined) {
                setReportMinutes(chosen);
                onEdit();
              }
            }}
          >
            {REPORT_MINUTES_CHOICES.map((minutes) => (
              <option key={minutes} value={minutes}>
                {t("settings.reportMinutes.option", { count: minutes })}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className={styles.group} hidden={category !== "alerts"}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={alertJumpsId}>
            {t("settings.alertJumps.label")}
          </label>
          <p id={alertJumpsHelpId} className={styles.help}>
            {t("settings.alertJumps.help")}
          </p>
          <select
            id={alertJumpsId}
            className={styles.select}
            value={alertJumps}
            disabled={saving}
            aria-describedby={alertJumpsHelpId}
            onChange={(event) => {
              const chosen = ALERT_JUMPS_CHOICES.find(
                (jumps) => String(jumps) === event.target.value,
              );
              if (chosen !== undefined) {
                setAlertJumps(chosen);
                onEdit();
              }
            }}
          >
            {ALERT_JUMPS_CHOICES.map((jumps) => (
              <option key={jumps} value={jumps}>
                {t("settings.alertJumps.option", { count: jumps })}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.field}>
          <label className={styles.check} htmlFor={alertSoundId}>
            <input
              id={alertSoundId}
              type="checkbox"
              checked={alertSound}
              disabled={saving}
              aria-describedby={alertSoundHelpId}
              onChange={(event) => {
                setAlertSound(event.target.checked);
                onEdit();
              }}
            />
            {t("settings.alertSound.label")}
          </label>
          <p id={alertSoundHelpId} className={styles.help}>
            {t("settings.alertSound.help")}
          </p>
        </div>
      </div>

      <div hidden={category !== "general"}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={localeId}>
            {t("settings.locale.label")}
          </label>
          <p id={localeHelpId} className={styles.help}>
            {t("settings.locale.help")}
          </p>
          <select
            id={localeId}
            className={styles.select}
            value={locale}
            disabled={saving}
            aria-describedby={localeHelpId}
            onChange={(event) => {
              if (isSettingsLocale(event.target.value)) {
                setLocale(event.target.value);
                onEdit();
              }
            }}
          >
            {SUPPORTED_LOCALES.map((code) => (
              <option key={code} value={code}>
                {t(`settings.locale.options.${code}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className={styles.actions}>
        {/* Not `disabled`, which would drop the keyboard focus to the page. */}
        <button type="submit" className={styles.primary} aria-disabled={saving}>
          {saving ? t("settings.saving") : t("settings.save")}
        </button>
        {saveState === "saved" && (
          <p role="status" className={styles.saved}>
            {t("settings.saved")}
          </p>
        )}
        {saveState === "error" && (
          <p role="alert" className={styles.error}>
            {t("settings.saveFailed")}
          </p>
        )}
      </div>
    </form>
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
  const { state, saveState, reload, save, clearSaveState } = useSettings();
  const [category, setCategory] = useState<Category>("intel");
  const [readingTerms, setReadingTerms] = useState(false);

  if (state.status !== "ok") {
    return (
      <div className={styles.content}>
        {state.status === "loading" && <p className={styles.message}>{t("settings.loading")}</p>}

        {state.status === "unauthorized" && (
          <>
            <p className={styles.message}>{t("settings.unauthorized")}</p>
            {loginAvailable && (
              <a className={styles.button} href={AUTH_LOGIN_PATH}>
                {t("auth.logIn")}
              </a>
            )}
          </>
        )}

        {state.status === "failed" && (
          <>
            <p role="alert" className={styles.error}>
              {t("settings.failed")}
            </p>
            <button type="button" className={styles.button} onClick={reload}>
              {t("settings.retry")}
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <div className={styles.body}>
      <nav className={styles.categories} aria-label={t("settings.categories.label")}>
        {CATEGORIES.map((name) => (
          <button
            key={name}
            type="button"
            className={styles.category}
            aria-current={category === name}
            onClick={() => {
              setCategory(name);
            }}
          >
            {t(`settings.categories.${name}`)}
          </button>
        ))}
      </nav>
      <div className={styles.content}>
        {/* Outside the form: the folder is this browser's, not a saved setting. */}
        <div hidden={category !== "intel"}>
          <IntelLogSettings />
        </div>
        <SettingsForm
          category={category}
          onShowCategory={setCategory}
          initial={state.value}
          saveState={saveState}
          onSave={save}
          onEdit={clearSaveState}
        />
        {category === "general" && (
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.button}
              aria-haspopup="dialog"
              onClick={() => {
                setReadingTerms(true);
              }}
            >
              {termsCopy.title}
            </button>
            {/* A page of its own, not a dialog: the address changes, which closes the settings. */}
            <a className={styles.button} href={PAGE_HASH.about}>
              {t("app.about")}
            </a>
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
 * reports stay, the enemy alerts, and display language. A modal dialog over the page, open at `#/settings`.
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
    // Easy to do by accident, so not with unsaved edits.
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
            <h2 id={titleId} className={frame.title}>
              {t("settings.title")}
            </h2>
            <button
              type="button"
              className={styles.close}
              aria-label={t("settings.close")}
              onClick={onClose}
            >
              <X size={18} aria-hidden />
            </button>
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
