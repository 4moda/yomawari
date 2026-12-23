import { AUTH_LOGIN_PATH, type AuthSession } from "@yomawari/shared/auth";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { streamSessionKey } from "../../application/activity-api.port";
import type { LatestSnapshotSource } from "../../application/latest-snapshot.port";
import { activeSession, loginSession, sessionKey, type AuthState } from "../hooks/use-auth.hook";
import { useAuth } from "../providers/auth-api.provider";
import { useAutoAnsiblex } from "../hooks/use-auto-ansiblex.hook";
import { useCurrentSettings } from "../hooks/use-current-settings.hook";
import { useLoginFailed } from "../hooks/use-login-failed.hook";
import { useTheme } from "../hooks/use-theme.hook";
import { AppShellTemplate } from "../templates/app-shell.template";
import { PAGE_HASH, useLocationHash } from "../hooks/use-location-hash.hook";
import { AboutPage } from "./about.page";
import { AccountSwitchPilotPage } from "./account-switch-pilot.page";
import { AppPage, type AppPageName } from "./app.page";
import { SettingsPage } from "./settings.page";
import { TermsPage } from "./terms.page";
import { LinkButton } from "../atoms/button.component";
import { Heading } from "../atoms/heading.component";
import { HomeLink } from "../atoms/home-link.component";
import { Text } from "../atoms/text.component";
import styles from "./site.module.scss";

type View = AppPageName | "about" | "settings";

function viewForHash(hash: string): View {
  if (hash === PAGE_HASH.about) return "about";
  if (hash === PAGE_HASH.settings) return "settings";
  return "intel";
}

const isAppPage = (view: View): view is AppPageName => view === "intel";

/**
 * The map, about page and settings dialog, selected by the address hash. Before the map: the login,
 * then the terms until they are accepted.
 */
export function SitePage({
  setIntelOwner,
  latestSnapshotSource,
}: {
  readonly setIntelOwner?: (session: AuthSession | null) => void;
  readonly latestSnapshotSource?: LatestSnapshotSource;
}) {
  const { t } = useTranslation();
  const view = viewForHash(useLocationHash());
  const about = view === "about";
  const auth = useAuth();
  const session = activeSession(auth.state);
  useTheme(useCurrentSettings(session !== null).settings?.theme);
  const generation = auth.state.status === "ok" ? auth.state.value.selectionGeneration : undefined;
  const pilot = session !== null && generation !== undefined;
  const onlineRoster =
    auth.state.status === "ok" && auth.state.value.onlineRosterLocationsAvailable === true;
  const autoAnsiblexEnabled =
    pilot && auth.state.status === "ok" && auth.state.value.autoAnsiblexAvailable === true;
  const autoAnsiblex = useAutoAnsiblex(
    auth.rosterApi,
    autoAnsiblexEnabled && !auth.loggingOut ? session : null,
  );
  const characterId = session?.characterId ?? null;
  const intelKey = pilot || session === null ? null : streamSessionKey(session);
  useLayoutEffect(() => {
    setIntelOwner?.(pilot ? null : session);
  }, [session, pilot, setIntelOwner]);
  const loginFailed = useLoginFailed();
  const signedIn = characterId !== null;
  const loggedIn = loginSession(auth.state) !== null;
  const asksTerms = loggedIn && !signedIn;
  const loginLink = useRef<HTMLAnchorElement>(null);
  const wasLoggedIn = useRef(false);
  const [loggedOut, setLoggedOut] = useState(false);
  const [dataDeleted, setDataDeleted] = useState(false);
  const logOut = async () => {
    const ok = await auth.logOut();
    if (ok) setLoggedOut(true);
    return ok;
  };
  useEffect(() => {
    if (wasLoggedIn.current && !loggedIn && !about) loginLink.current?.focus();
    wasLoggedIn.current = loggedIn;
  }, [loggedIn, about]);
  const map = useRef<HTMLDivElement>(null);
  const askedTerms = useRef(false);
  useEffect(() => {
    // The map replaced the button that was pressed.
    if (askedTerms.current && signedIn) map.current?.querySelector("h1")?.focus();
    askedTerms.current = asksTerms;
  }, [signedIn, asksTerms]);
  const aboutPage = useRef<HTMLDivElement>(null);
  // The view at the last render.
  const shown = useRef<View>(view);
  useEffect(() => {
    document.title =
      view === "about"
        ? t("about.documentTitle")
        : view === "settings"
          ? t("settings.documentTitle")
          : t("app.title");
    const before = shown.current;
    shown.current = view;
    // A history entry of the settings remembers, from its first visit (no state yet), whether
    // the entry before it was the map: back and forward bring the same answer.
    if (view === "settings" && window.history.state === null) {
      window.history.replaceState({ overPage: isAppPage(before) }, "");
    }
    if (before === view) return;
    // The focus moves only when the page changes (the dialog looks after its own): the new
    // page's title takes it, as after a page load the reader starts at the top.
    if ((before === "about") === (view === "about")) return;
    const target = view === "about" ? aboutPage : map;
    target.current?.querySelector("h1")?.focus();
  }, [view, t]);

  // Back, so that the browser's back button does not open the dialog again. Without an entry of
  // a page to go back to (a link or a reload straight to the settings), the address is replaced.
  const closeSettings = useCallback(() => {
    // Already closed, by the browser's back button.
    if (window.location.hash !== PAGE_HASH.settings) return;
    const entry = window.history.state as { readonly overPage?: boolean } | null;
    if (entry?.overPage === true) window.history.back();
    else window.location.replace(PAGE_HASH.intel);
  }, []);

  if (pilot) {
    return (
      <AccountSwitchPilotPage
        key={
          onlineRoster
            ? `online:${session.createdAt}:${session.expiresAt}`
            : `${sessionKey(session)}:${String(generation)}`
        }
        auth={auth}
        session={session}
        generation={generation}
        latestSnapshotSource={latestSnapshotSource}
        autoAnsiblex={autoAnsiblexEnabled ? autoAnsiblex : undefined}
      />
    );
  }

  return (
    <>
      <div ref={map} hidden={about}>
        {session !== null ? (
          <AppPage
            key={sessionKey(session)}
            auth={{ ...auth, logOut }}
            loginFailed={loginFailed}
            pasteEnabled={isAppPage(view)}
            intelSessionKey={intelKey}
          />
        ) : about ? null : asksTerms ? (
          <TermsPage onAccept={auth.acceptTerms} onLogOut={logOut} />
        ) : (
          <LoginScreen
            state={auth.state}
            loginFailed={loginFailed && !loggedOut && !dataDeleted}
            dataDeleted={dataDeleted}
            loginLink={loginLink}
          />
        )}
      </div>
      {about && (
        <div ref={aboutPage}>
          <AboutPage />
        </div>
      )}
      {signedIn && (
        <SettingsPage
          open={view === "settings"}
          onClose={closeSettings}
          onDeleted={() => {
            setDataDeleted(true);
            closeSettings();
          }}
        />
      )}
    </>
  );
}

function LoginScreen({
  state,
  loginFailed,
  dataDeleted,
  loginLink,
}: {
  readonly state: AuthState;
  readonly loginFailed: boolean;
  readonly dataDeleted: boolean;
  readonly loginLink: React.RefObject<HTMLAnchorElement | null>;
}) {
  const { t } = useTranslation();
  return (
    <AppShellTemplate
      header={
        <Heading as="h1" size="title" tabIndex={-1}>
          <HomeLink>{t("app.title")}</HomeLink>
        </Heading>
      }
    >
      <div className={styles.login}>
        {loginFailed && (
          <Text role="alert" tone="danger">
            {t("auth.failed")}
          </Text>
        )}
        {dataDeleted && <Text role="status">{t("savedData.done")}</Text>}
        {state.status === "loading" && <Text role="status">{t("auth.checkingSession")}</Text>}
        {state.status === "error" && <Text role="status">{t("auth.sessionCheckFailed")}</Text>}
        {state.status === "ok" &&
          (state.value.loginAvailable ? (
            <LinkButton variant="primary" ref={loginLink} href={AUTH_LOGIN_PATH}>
              {t("auth.logIn")}
            </LinkButton>
          ) : (
            <Text>{t("auth.notConfigured")}</Text>
          ))}
        {/* The CCP notice is there, and the settings that link to it need a login. */}
        <div className={styles.about}>
          <Text>
            <a href={PAGE_HASH.about}>{t("app.about")}</a>
          </Text>
        </div>
      </div>
    </AppShellTemplate>
  );
}
