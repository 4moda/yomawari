import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import {
  SUPPORTED_LOCALES,
  WATCH_RANGE_MAX,
  WATCH_RANGE_MIN,
  type SettingsDto,
  type SettingsLocale,
} from "@yomawari/shared/settings";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../hooks/use-auth.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useSettings, type SettingsSaveState } from "../hooks/use-settings.hook";
import { IntelChannelList } from "../molecules/intel-channel-list.component";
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
  const localeId = useId();
  const [intelChannels, setIntelChannels] = useState<readonly string[]>(initial.intelChannels);
  const [watchRange, setWatchRange] = useState<number>(initial.watchRange);
  const [locale, setLocale] = useState<SettingsLocale>(initial.locale);
  const saving = saveState === "saving";

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        void onSave({ intelChannels, watchRange, locale }).then((saved) => {
          if (saved !== null) {
            setIntelChannels(saved.intelChannels);
            setWatchRange(saved.watchRange);
            setLocale(saved.locale);
          }
        });
      }}
    >
      <IntelChannelList
        channels={intelChannels}
        disabled={saving}
        onChange={(next) => {
          setIntelChannels(next);
          onEdit();
        }}
      />

      <div className={styles.field}>
        <label className={styles.label} htmlFor={watchRangeId}>
          {t("settings.watchRange.label")}
        </label>
        <p className={styles.help}>{t("settings.watchRange.help")}</p>
        <select
          id={watchRangeId}
          className={styles.select}
          value={watchRange}
          disabled={saving}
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
        <label className={styles.label} htmlFor={localeId}>
          {t("settings.locale.label")}
        </label>
        <p className={styles.help}>{t("settings.locale.help")}</p>
        <select
          id={localeId}
          className={styles.select}
          value={locale}
          disabled={saving}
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
 * The logged-in pilot's settings: intel channels, route watch range, and display language.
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
        <SettingsForm
          initial={state.value}
          saveState={saveState}
          onSave={save}
          onEdit={clearSaveState}
        />
      )}
    </AppShellTemplate>
  );
}
