import { INTEL_CHANNEL_MAX_LENGTH, INTEL_CHANNELS_MAX } from "@yomawari/shared/settings";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styles from "./intel-channel-list.module.scss";

const CONTROL_CHAR = /\p{Cc}/u;

type ChannelError = "empty" | "controlChars" | "tooLong" | "tooMany" | "duplicate";

function validateChannel(raw: string, existing: readonly string[]): ChannelError | null {
  if (CONTROL_CHAR.test(raw)) return "controlChars";
  const trimmed = raw.trim();
  if (trimmed === "") return "empty";
  if (trimmed.length > INTEL_CHANNEL_MAX_LENGTH) return "tooLong";
  if (existing.length >= INTEL_CHANNELS_MAX) return "tooMany";
  const key = trimmed.toLowerCase();
  if (existing.some((channel) => channel.toLowerCase() === key)) return "duplicate";
  return null;
}

interface IntelChannelListProps {
  readonly channels: readonly string[];
  readonly disabled: boolean;
  readonly onChange: (channels: readonly string[]) => void;
}

/**
 * Editable list of intel channel names, enforcing the same rules as the server's Settings entity
 * before the user submits the settings form.
 */
export function IntelChannelList({ channels, disabled, onChange }: IntelChannelListProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<ChannelError | null>(null);

  function addChannel() {
    if (disabled) return;
    const problem = validateChannel(draft, channels);
    if (problem !== null) {
      setError(problem);
      inputRef.current?.focus();
      return;
    }
    onChange([...channels, draft.trim()]);
    setDraft("");
    setError(null);
    inputRef.current?.focus();
  }

  function removeChannel(index: number) {
    if (disabled) return;
    onChange(channels.filter((_, i) => i !== index));
    setError(null);
  }

  function errorMessage(problem: ChannelError): string {
    switch (problem) {
      case "empty":
        return t("settings.channels.errors.empty");
      case "controlChars":
        return t("settings.channels.errors.controlChars");
      case "tooLong":
        return t("settings.channels.errors.tooLong", { max: INTEL_CHANNEL_MAX_LENGTH });
      case "tooMany":
        return t("settings.channels.errors.tooMany", { max: INTEL_CHANNELS_MAX });
      case "duplicate":
        return t("settings.channels.errors.duplicate");
    }
  }

  return (
    <div className={styles.section}>
      <h2 className={styles.heading}>{t("settings.channels.heading")}</h2>
      <p className={styles.help}>{t("settings.channels.help")}</p>

      {channels.length === 0 ? (
        <p className={styles.empty}>{t("settings.channels.empty")}</p>
      ) : (
        <ul className={styles.list}>
          {channels.map((channel, index) => (
            <li key={channel.toLowerCase()} className={styles.item}>
              <span className={styles.name}>{channel}</span>
              <button
                type="button"
                className={styles.remove}
                disabled={disabled}
                aria-label={t("settings.channels.removeLabel", { channel })}
                onClick={() => {
                  removeChannel(index);
                }}
              >
                {t("settings.channels.remove")}
              </button>
            </li>
          ))}
        </ul>
      )}

      <label className={styles.label} htmlFor={inputId}>
        {t("settings.channels.inputLabel")}
      </label>
      <div className={styles.row}>
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          className={styles.input}
          value={draft}
          disabled={disabled}
          placeholder={t("settings.channels.placeholder")}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? errorId : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            if (error !== null) setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              // Add to the list without submitting the surrounding settings form.
              event.preventDefault();
              addChannel();
            }
          }}
        />
        <button type="button" className={styles.add} disabled={disabled} onClick={addChannel}>
          {t("settings.channels.add")}
        </button>
      </div>
      {error !== null && (
        <p id={errorId} role="alert" className={styles.error}>
          {errorMessage(error)}
        </p>
      )}
    </div>
  );
}
