import { INTEL_CHANNEL_MAX_LENGTH, INTEL_CHANNELS_MAX } from "@yomawari/shared/settings";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import styles from "./intel-channel-list.module.scss";

const CONTROL_CHAR = /\p{Cc}/u;

export type IntelChannelError = "empty" | "controlChars" | "tooLong" | "tooMany" | "duplicate";

/** Checks a candidate channel name against the same rules enforced by the server's Settings entity. */
export function validateIntelChannel(
  raw: string,
  existing: readonly string[],
): IntelChannelError | null {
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
  readonly draft: string;
  readonly error: IntelChannelError | null;
  readonly disabled: boolean;
  readonly inputRef?: RefObject<HTMLInputElement | null>;
  /** Channels found in the log folder, to add with a click; null while there is no listing. */
  readonly found?: readonly string[] | null;
  readonly onDraftChange: (draft: string) => void;
  readonly onErrorChange: (error: IntelChannelError | null) => void;
  readonly onChange: (channels: readonly string[]) => void;
}

type RemoveFocusTarget =
  { readonly target: "input" } | { readonly target: "remove"; index: number };

/**
 * Editable list of intel channel names, enforcing the same rules as the server's Settings entity
 * before the user submits the settings form. Keeps keyboard focus on a sensible neighbour when an
 * item is removed.
 */
export function IntelChannelList({
  channels,
  draft,
  error,
  disabled,
  inputRef,
  found = null,
  onDraftChange,
  onErrorChange,
  onChange,
}: IntelChannelListProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const helpId = useId();
  const errorId = useId();
  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const resolvedInputRef = inputRef ?? fallbackInputRef;
  const listRef = useRef<HTMLUListElement>(null);
  // A new object per removal so the effect runs after the DOM updates.
  const [focusTo, setFocusTo] = useState<RemoveFocusTarget | null>(null);

  useEffect(() => {
    if (focusTo === null) return;
    if (focusTo.target === "input") {
      resolvedInputRef.current?.focus();
    } else {
      listRef.current?.querySelectorAll<HTMLButtonElement>("button")[focusTo.index]?.focus();
    }
  }, [focusTo, resolvedInputRef]);

  function addChannel() {
    if (disabled) return;
    const problem = validateIntelChannel(draft, channels);
    if (problem !== null) {
      onErrorChange(problem);
      resolvedInputRef.current?.focus();
      return;
    }
    onChange([...channels, draft.trim()]);
    onDraftChange("");
    onErrorChange(null);
    resolvedInputRef.current?.focus();
  }

  // Without those in the list already, and those the list would refuse.
  const offered = (found ?? []).filter((name) => validateIntelChannel(name, channels) === null);

  function addFound(name: string) {
    if (disabled) return;
    onChange([...channels, name]);
    onErrorChange(null);
    // The pressed button goes away.
    resolvedInputRef.current?.focus();
  }

  function removeChannel(index: number) {
    if (disabled) return;
    const next = channels.filter((_, i) => i !== index);
    onChange(next);
    onErrorChange(null);
    setFocusTo(
      next.length === 0
        ? { target: "input" }
        : { target: "remove", index: Math.min(index, next.length - 1) },
    );
  }

  function errorMessage(problem: IntelChannelError): string {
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
      <p id={helpId} className={styles.help}>
        {t("settings.channels.help")}
      </p>

      {channels.length === 0 ? (
        <p className={styles.empty}>{t("settings.channels.empty")}</p>
      ) : (
        <ul ref={listRef} className={styles.list}>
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
          ref={resolvedInputRef}
          id={inputId}
          type="text"
          className={styles.input}
          value={draft}
          disabled={disabled}
          placeholder={t("settings.channels.placeholder")}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? `${helpId} ${errorId}` : helpId}
          onChange={(event) => {
            onDraftChange(event.target.value);
            if (error !== null) onErrorChange(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              if (event.nativeEvent.isComposing) return;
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

      {found !== null && found.length === 0 && (
        <p className={styles.found}>{t("settings.channels.noneFound")}</p>
      )}
      {offered.length > 0 && (
        <div className={styles.found}>
          {t("settings.channels.found")}
          <ul className={styles.offers}>
            {offered.map((name) => (
              <li key={name.toLowerCase()}>
                <button
                  type="button"
                  className={styles.add}
                  disabled={disabled}
                  aria-label={t("settings.channels.addLabel", { channel: name })}
                  onClick={() => {
                    addFound(name);
                  }}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
