import {
  AUTH_CALLBACK_PATH,
  type AuthRosterResponse,
  type AuthSession,
} from "@yomawari/shared/auth";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AuthApi } from "../../application/auth-api.port";
import { characterPortraitUrl } from "../../domain/portrait-url.service";
import styles from "./account-status.module.scss";

function authorizeUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.hash) return null;
    const eve =
      url.origin === "https://login.eveonline.com" && url.pathname === "/v2/oauth/authorize";
    const fake = url.origin === window.location.origin && url.pathname === AUTH_CALLBACK_PATH;
    return eve || fake ? url : null;
  } catch {
    return null;
  }
}

function callbackFailed(): boolean {
  return new URL(window.location.href).searchParams.get("addCharacter") === "failed";
}

type RosterState = AuthRosterResponse | "loading" | "failed";

/** A disclosure, not an ARIA menu: the character rows have no switch action yet. */
export function AccountRoster({ session, api }: { session: AuthSession; api: AuthApi }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(callbackFailed);
  const [addFailed, setAddFailed] = useState(callbackFailed);
  const [roster, setRoster] = useState<RosterState>("loading");
  const [adding, setAdding] = useState(false);
  const active = useRef(false);
  const inFlight = useRef(false);
  const summary = useRef<HTMLElement>(null);

  useEffect(() => {
    active.current = true;
    if (callbackFailed()) {
      const url = new URL(window.location.href);
      url.searchParams.delete("addCharacter");
      window.history.replaceState(window.history.state as unknown, "", url.href);
    }
    return () => {
      active.current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    if (open) {
      const fetchRoster = async () => {
        const result = await api.roster?.().catch(() => null);
        if (!current) return;
        setRoster(
          result?.kind === "ok" && result.value.activeCharacterId === session.characterId
            ? result.value
            : "failed",
        );
      };
      void fetchRoster();
    }
    return () => {
      current = false;
    };
  }, [api, open, session.characterId]);

  async function add() {
    if (inFlight.current) return;
    inFlight.current = true;
    setAdding(true);
    setAddFailed(false);
    const result = await api.startAddCharacter?.().catch(() => null);
    if (!active.current) return;
    const url = result?.kind === "ok" ? authorizeUrl(result.value.redirect) : null;
    if (url !== null) {
      window.location.assign(url.href);
      return;
    }
    inFlight.current = false;
    setAdding(false);
    setAddFailed(true);
  }

  return (
    <details
      className={styles.roster}
      open={open}
      onToggle={(event) => {
        const nextOpen = event.currentTarget.open;
        setOpen(nextOpen);
        if (!nextOpen) setRoster("loading");
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        setOpen(false);
        summary.current?.focus();
      }}
    >
      <summary
        ref={summary}
        className={styles["roster-summary"]}
        aria-label={t("auth.characterRoster") + ": " + session.characterName}
      >
        <img
          className={styles.portrait}
          src={characterPortraitUrl(session.characterId, 32)}
          alt=""
          width={32}
          height={32}
        />
        <span className={styles.name}>{session.characterName}</span>
      </summary>
      <div className={styles["roster-panel"]}>
        {roster === "loading" ? (
          <p role="status">{t("auth.loadingCharacters")}</p>
        ) : roster === "failed" ? (
          <p role="status">{t("auth.rosterUnavailable")}</p>
        ) : (
          <ul aria-label={t("auth.characterRoster")}>
            {roster.characters.map(({ characterId, characterName }) => (
              <li className={styles["roster-entry"]} key={characterId}>
                <span>{characterName ?? t("auth.unnamedCharacter", { id: characterId })}</span>
                {characterId === session.characterId && <small>{t("auth.currentCharacter")}</small>}
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className={styles.button}
          disabled={adding}
          onClick={() => void add()}
        >
          {t("auth.addCharacter")}
        </button>
        {addFailed && <p role="alert">{t("auth.addCharacterFailed")}</p>}
      </div>
    </details>
  );
}
