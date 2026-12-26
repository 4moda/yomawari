import {
  AUTH_CALLBACK_PATH,
  type AuthRosterResponse,
  type AuthSession,
} from "@yomawari/shared/auth";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AuthApi } from "../../application/auth-api.port";
import { ItemButton } from "../atoms/item-button.component";
import { Loading } from "../atoms/loading.component";
import { Text } from "../atoms/text.component";
import { AccountMenu, CharacterEntry } from "./account-menu.component";
import styles from "./account-menu.module.scss";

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

export interface SwitchPilot {
  readonly generation: number;
  readonly onStarting: () => void;
  readonly verifySelection?: (characterId: number, generation: number) => Promise<boolean>;
  readonly focusAfterSelection?: boolean;
  readonly onUncertain?: () => void;
}

function pilotNotice() {
  const result = new URL(window.location.href).searchParams.get("switchCharacter");
  return result === "selected" || result === "stale" || result === "failed" ? result : null;
}

function reloadSelection(result: "selected" | "stale" | "failed"): void {
  const url = new URL(window.location.href);
  url.searchParams.set("switchCharacter", result);
  // Read authoritative /me again. Never assume the attempted character won.
  window.location.replace(url.href);
}

/** The account menu with all its characters, and one more to add. The separate local switch pilot can act on roster entries. */
export function AccountRoster({
  session,
  api,
  accountSetup = false,
  switchPilot,
  warning = null,
  children,
}: {
  session: AuthSession;
  api: AuthApi;
  accountSetup?: boolean;
  switchPilot?: SwitchPilot;
  /** As in `AccountMenu`. */
  warning?: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [notice] = useState(() => (switchPilot ? pilotNotice() : null));
  const [open, setOpen] = useState(
    () => callbackFailed() || notice === "stale" || notice === "failed",
  );
  const [addFailed, setAddFailed] = useState(callbackFailed);
  const [roster, setRoster] = useState<RosterState>("loading");
  const [adding, setAdding] = useState(false);
  const [switching, setSwitching] = useState(false);
  const active = useRef(false);
  const inFlight = useRef(false);
  const summary = useRef<HTMLElement>(null);
  const focusAfterSelection = switchPilot?.focusAfterSelection === true;
  useEffect(() => {
    if (focusAfterSelection) summary.current?.focus();
  }, [focusAfterSelection]);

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
    if (notice === null) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("switchCharacter");
    window.history.replaceState(window.history.state as unknown, "", url.href);
    summary.current?.focus();
  }, [notice]);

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

  const changeOpen = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) setRoster("loading");
  }, []);

  async function add() {
    if (inFlight.current) return;
    inFlight.current = true;
    setAdding(true);
    setAddFailed(false);
    const result = await api.startAddCharacter?.(accountSetup).catch(() => null);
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

  async function select(characterId: number) {
    if (inFlight.current || !switchPilot || !api.selectCharacter) return;
    inFlight.current = true;
    setSwitching(true);
    switchPilot.onStarting();
    const stillActive = () => active.current;
    const result = await api
      .selectCharacter({ characterId, generation: switchPilot.generation })
      .catch(() => "failed" as const);
    if (!stillActive()) return;
    // Even a lost response may have committed. Do not restore the old location or replay.
    if (result === "selected" && switchPilot.verifySelection) {
      if (await switchPilot.verifySelection(characterId, switchPilot.generation)) return;
      if (!stillActive()) return;
      switchPilot.onUncertain?.();
      reloadSelection("failed");
      return;
    }
    switchPilot.onUncertain?.();
    reloadSelection(result);
  }

  return (
    <AccountMenu
      session={session}
      open={open}
      onOpenChange={changeOpen}
      trigger={summary}
      warning={warning}
      characters={
        <>
          {/* The roster does not tell which of the others need a new login: they get no mark. */}
          <CharacterEntry
            characterId={session.characterId}
            name={session.characterName}
            loginWarning={warning}
          >
            <Text as="span" size="small" tone="muted">
              {t("auth.currentCharacter")}
            </Text>
          </CharacterEntry>
          {typeof roster === "object" &&
            roster.characters
              .filter(({ characterId }) => characterId !== session.characterId)
              .map(({ characterId, characterName }) => {
                const name = characterName ?? t("auth.unnamedCharacter", { id: characterId });
                return (
                  <CharacterEntry key={characterId} characterId={characterId} name={name}>
                    {switchPilot && api.selectCharacter && (
                      <ItemButton
                        aria-label={t("auth.switchTo", { name })}
                        disabled={adding || switching}
                        onClick={() => void select(characterId)}
                      >
                        {t("auth.switchCharacter")}
                      </ItemButton>
                    )}
                  </CharacterEntry>
                );
              })}
        </>
      }
    >
      {roster === "loading" && <Loading label={t("auth.loadingCharacters")} rows={1} />}
      {roster === "failed" && (
        <Text role="status" tone="muted">
          {t("auth.rosterUnavailable")}
        </Text>
      )}
      {accountSetup && <Text tone="muted">{t("auth.accountSetupDescription")}</Text>}
      <ItemButton disabled={adding || switching} onClick={() => void add()}>
        <span aria-hidden="true">+</span>
        {t(accountSetup ? "auth.accountSetup" : "auth.addCharacter")}
      </ItemButton>
      {addFailed && (
        <Text role="alert" tone="danger">
          {t(accountSetup ? "auth.accountSetupFailed" : "auth.addCharacterFailed")}
        </Text>
      )}
      {notice === "failed" && (
        <Text role="alert" tone="danger">
          {t("auth.switchFailed")}
        </Text>
      )}
      {notice === "stale" && (
        <Text role="alert" tone="danger">
          {t("auth.switchStale")}
        </Text>
      )}
      <div className={styles.actions}>{children}</div>
    </AccountMenu>
  );
}
