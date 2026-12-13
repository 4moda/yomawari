import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import {
  REPORT_MINUTES_CHOICES,
  SUPPORTED_LOCALES,
  WATCH_RANGE_MAX,
  WATCH_RANGE_MIN,
  type ReportMinutes,
  type SettingsDto,
  type SettingsLocale,
} from "@yomawari/shared/settings";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../hooks/use-auth.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useSettings, type SettingsSaveState } from "../hooks/use-settings.hook";
import {
  IntelChannelList,
  validateIntelChannel,
  type IntelChannelError,
} from "../molecules/intel-channel-list.component";
import { IntelLogSettings } from "../organisms/intel-log-settings.component";
import { useIntelLogs } from "../providers/intel-logs.provider";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./settings.module.scss";

const WATCH_RANGES = Array.from(
  { length: WATCH_RANGE_MAX - WATCH_RANGE_MIN + 1 },
  (_, index) => WATCH_RANGE_MIN + index,
);

function isSettingsLocale(value: string): value is SettingsLocale {
  return SUPPORTED_LOCALES.some((locale) => locale === value);
}

interface SettingsFormProps {
  readonly initial: SettingsDto;
  readonly saveState: SettingsSaveState;
  readonly onSave: (next: SettingsDto) => Promise<SettingsDto | null>;
  readonly onEdit: () => void;
}

function SettingsForm({ initial, saveState, onSave, onEdit }: SettingsFormProps) {
  const { t } = useTranslation();
  const watchRangeId = useId();
  const watchRangeHelpId = useId();
  const reportMinutesId = useId();
  const reportMinutesHelpId = useId();
  const localeId = useId();
  const localeHelpId = useId();
  const channelInputRef = useRef<HTMLInputElement>(null);
  const [intelChannels, setIntelChannels] = useState<readonly string[]>(initial.intelChannels);
  const [channelDraft, setChannelDraft] = useState("");
  const [channelError, setChannelError] = useState<IntelChannelError | null>(null);
  const [watchRange, setWatchRange] = useState<number>(initial.watchRange);
  const [locale, setLocale] = useState<SettingsLocale>(initial.locale);
  const [reportMinutes, setReportMinutes] = useState<ReportMinutes>(initial.reportMinutes);
  const saving = saveState === "saving";
  // The channels the log folder shows, to choose from; listed again for another folder.
  const { channelNames } = useIntelLogs();
  const [found, setFound] = useState<readonly string[] | null>(null);
  useEffect(() => {
    let current = true;
    void channelNames().then((names) => {
      if (current) setFound(names);
    });
    return () => {
      current = false;
    };
  }, [channelNames]);

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        let nextChannels = intelChannels;
        if (channelDraft !== "") {
          // Validate pending input so typed channels are not silently dropped on Save.
          const problem = validateIntelChannel(channelDraft, intelChannels);
          if (problem !== null) {
            setChannelError(problem);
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
        const next = { intelChannels: nextChannels, watchRange, locale, reportMinutes };
        void onSave(next).then((saved) => {
          if (saved !== null) {
            setIntelChannels(saved.intelChannels);
            setWatchRange(saved.watchRange);
            setLocale(saved.locale);
            setReportMinutes(saved.reportMinutes);
          }
        });
      }}
    >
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

      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={saving}>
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

/**
 * The logged-in pilot's settings: intel channels, route watch range, how long enemy
 * reports stay, and display language.
 * Reached at `#/settings` from the header when logged in.
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const { state, saveState, reload, save, clearSaveState } = useSettings();
  const loginAvailable = auth.state.status === "ok" && auth.state.value.loginAvailable;

  return (
    <AppShellTemplate
      header={
        <>
          {/* Takes the focus when the page opens (tabindex -1: from code only). */}
          <h1 className={styles.title} tabIndex={-1}>
            {t("settings.title")}
          </h1>
          <a className={styles.link} href={PAGE_HASH.map}>
            {t("settings.back")}
          </a>
        </>
      }
    >
      {state.status === "loading" && <p className={styles.message}>{t("settings.loading")}</p>}

      {state.status === "unauthorized" && (
        <div className={styles.content}>
          <p className={styles.message}>{t("settings.unauthorized")}</p>
          {loginAvailable && (
            <a className={styles.button} href={AUTH_LOGIN_PATH}>
              {t("auth.logIn")}
            </a>
          )}
        </div>
      )}

      {state.status === "failed" && (
        <div className={styles.content}>
          <p role="alert" className={styles.error}>
            {t("settings.failed")}
          </p>
          <button type="button" className={styles.button} onClick={reload}>
            {t("settings.retry")}
          </button>
        </div>
      )}

      {state.status === "ok" && (
        <div className={styles.sections}>
          {/* Outside the form: the folder is this browser's, not a saved setting. */}
          <IntelLogSettings />
          <SettingsForm
            initial={state.value}
            saveState={saveState}
            onSave={save}
            onEdit={clearSaveState}
          />
        </div>
      )}
    </AppShellTemplate>
  );
}
