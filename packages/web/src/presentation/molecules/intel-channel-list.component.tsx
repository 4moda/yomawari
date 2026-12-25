import { INTEL_CHANNEL_MAX_LENGTH, INTEL_CHANNELS_MAX } from "@yomawari/shared/settings";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Bubble } from "../atoms/bubble.component";
import { Button } from "../atoms/button.component";
import { Input } from "../atoms/field.component";
import { Heading } from "../atoms/heading.component";
import { Text } from "../atoms/text.component";
import { useAnalytics } from "../providers/analytics.provider";
import styles from "./intel-channel-list.module.scss";

const CONTROL_CHAR = /\p{Cc}/u;
const MAX_SUGGESTIONS = 8;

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
  readonly inputRef?: RefObject<HTMLInputElement | null>;
  /** Recent channels found in the permitted log folder; null while there is no listing. */
  readonly found?: readonly string[] | null;
  /** Points at the input while there is no channel yet: the next step of the first setup. */
  readonly guided?: boolean;
  readonly onDraftChange: (draft: string) => void;
  readonly onErrorChange: (error: IntelChannelError | null) => void;
  readonly onChange: (channels: readonly string[]) => void;
}

type RemoveFocusTarget =
  { readonly target: "input" } | { readonly target: "remove"; index: number };

/**
 * Editable list of intel channel names, enforcing the same rules as the server's Settings entity
 * before a change is saved. Keeps keyboard focus on a sensible neighbour when an
 * item is removed.
 */
export function IntelChannelList({
  channels,
  draft,
  error,
  inputRef,
  found = null,
  guided = false,
  onDraftChange,
  onErrorChange,
  onChange,
}: IntelChannelListProps) {
  const { t } = useTranslation();
  const analytics = useAnalytics();
  const inputId = useId();
  const helpId = useId();
  const errorId = useId();
  const suggestionsId = useId();
  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const resolvedInputRef = inputRef ?? fallbackInputRef;
  const listRef = useRef<HTMLUListElement>(null);
  // A new object per removal so the effect runs after the DOM updates.
  const [focusTo, setFocusTo] = useState<RemoveFocusTarget | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlight, setHighlight] = useState<{
    readonly source: readonly string[] | null;
    readonly name: string;
  } | null>(null);

  useEffect(() => {
    if (focusTo === null) return;
    if (focusTo.target === "input") {
      resolvedInputRef.current?.focus();
    } else {
      listRef.current?.querySelectorAll<HTMLButtonElement>("button")[focusTo.index]?.focus();
    }
  }, [focusTo, resolvedInputRef]);

  function hideSuggestions() {
    setShowSuggestions(false);
    setHighlight(null);
  }

  function addChannel(raw: string) {
    const problem = validateIntelChannel(raw, channels);
    if (problem !== null) {
      onErrorChange(problem);
      resolvedInputRef.current?.focus();
      return;
    }
    onChange([...channels, raw.trim()]);
    analytics?.count("add_intel_channel");
    onDraftChange("");
    onErrorChange(null);
    resolvedInputRef.current?.focus();
    hideSuggestions();
  }

  const query = draft.trim().toLowerCase();
  const matches: string[] = [];
  if (query !== "") {
    const prefixes: string[] = [];
    const seen = new Set<string>();
    for (const name of found ?? []) {
      const key = name.trim().toLowerCase();
      if (!key.includes(query) || seen.has(key) || validateIntelChannel(name, channels) !== null)
        continue;
      seen.add(key);
      if (key.startsWith(query)) prefixes.push(name);
      else if (matches.length < MAX_SUGGESTIONS) matches.push(name);
      if (prefixes.length === MAX_SUGGESTIONS) break;
    }
    matches.unshift(...prefixes);
    matches.length = Math.min(matches.length, MAX_SUGGESTIONS);
  }
  const expanded = showSuggestions && matches.length > 0;
  const activeIndex =
    expanded && highlight?.source === found ? matches.indexOf(highlight.name) : -1;
  const activeId = activeIndex < 0 ? undefined : `${suggestionsId}-${String(activeIndex)}`;
  // What appears below the input can be out of sight, under the edge of what scrolls.
  const shownId = activeId ?? (error !== null ? errorId : expanded ? suggestionsId : undefined);
  useEffect(() => {
    const shown = shownId === undefined ? null : document.getElementById(shownId);
    if (typeof shown?.scrollIntoView === "function") shown.scrollIntoView({ block: "nearest" });
  }, [shownId]);

  function removeChannel(index: number) {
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
      <Heading as="h3" size="group">
        {t("settings.channels.heading")}
      </Heading>
      <Text id={helpId} size="medium" tone="muted">
        {t("settings.channels.help")}
      </Text>

      {channels.length === 0 ? (
        <Text tone="muted">{t("settings.channels.empty")}</Text>
      ) : (
        <ul ref={listRef} className={styles.list}>
          {channels.map((channel, index) => (
            <li key={channel.toLowerCase()} className={styles.item}>
              <Text as="span">{channel}</Text>
              <Button
                aria-label={t("settings.channels.removeLabel", { channel })}
                onClick={() => {
                  removeChannel(index);
                }}
              >
                {t("settings.channels.remove")}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Text as="label" size="medium" htmlFor={inputId}>
        {t("settings.channels.inputLabel")}
      </Text>
      <div className={styles.row}>
        <Input
          ref={resolvedInputRef}
          id={inputId}
          role="combobox"
          autoComplete="off"
          value={draft}
          placeholder={t("settings.channels.placeholder")}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? `${helpId} ${errorId}` : helpId}
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? suggestionsId : undefined}
          aria-activedescendant={activeId}
          onFocus={() => {
            setShowSuggestions(true);
          }}
          onBlur={hideSuggestions}
          onChange={(event) => {
            onDraftChange(event.target.value);
            setShowSuggestions(true);
            setHighlight(null);
            if (error !== null) onErrorChange(null);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length > 0) {
              event.preventDefault();
              setShowSuggestions(true);
              const step = event.key === "ArrowDown" ? 1 : -1;
              const from = activeIndex < 0 && step < 0 ? 0 : activeIndex;
              const name = matches[(from + step + matches.length) % matches.length];
              if (name !== undefined) setHighlight({ name, source: found });
            } else if (event.key === "Escape" && expanded) {
              event.preventDefault(); // First Escape dismisses the list, not the Settings dialog.
              event.stopPropagation();
              hideSuggestions();
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (highlight !== null && activeIndex < 0) {
                // The offered channel changed or disappeared since the user navigated to it.
                hideSuggestions();
              } else {
                addChannel(matches[activeIndex] ?? draft);
              }
            }
          }}
        />
        <Button
          onClick={() => {
            addChannel(draft);
          }}
        >
          {t("settings.channels.add")}
        </Button>
      </div>
      {guided && channels.length === 0 && draft === "" && error === null && (
        <Bubble tone="normal">
          <Text size="medium">{t("guide.nextChannel")}</Text>
        </Bubble>
      )}
      {error !== null && (
        <Text id={errorId} role="alert" tone="danger">
          {errorMessage(error)}
        </Text>
      )}

      {found !== null && found.length === 0 && (
        <Text size="medium" tone="muted">
          {t("settings.channels.noneFound")}
        </Text>
      )}
      {expanded && (
        <div>
          <Text size="medium" tone="muted">
            {t("settings.channels.suggestions")}
          </Text>
          <ul
            className={styles.offers}
            id={suggestionsId}
            role="listbox"
            aria-label={t("settings.channels.suggestions")}
          >
            {matches.map((name, index) => (
              <li
                key={name.toLowerCase()}
                id={`${suggestionsId}-${String(index)}`}
                role="option"
                aria-selected={index === activeIndex}
                // The text input retains focus, including on mouse selection.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  addChannel(name);
                }}
              >
                <Text as="span">{name}</Text>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
