import { useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { NEIGHBORHOOD_DEFAULT_JUMPS, SYSTEM_SEARCH_MIN_LENGTH } from "@yomawari/shared/map";
import { DismissibleNotice } from "../atoms/dismissible-notice.component";
import { JumpSelect } from "../atoms/jump-select.component";
import { type AppView, ViewSwitch } from "../atoms/view-switch.component";
import { useApiResult } from "../hooks/use-api-result.hook";
import { useAuth } from "../hooks/use-auth.hook";
import { useLoginFailed } from "../hooks/use-login-failed.hook";
import { useUniverse } from "../hooks/use-universe.hook";
import { AccountStatus } from "../molecules/account-status.component";
import { SystemSearch } from "../molecules/system-search.component";
import { NeighborhoodPanel } from "../organisms/neighborhood-panel.component";
import { UniverseMap } from "../organisms/universe-map.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./app.module.scss";

const LICENSE_URL = "https://developers.eveonline.com/license-agreement";

/**
 * The map page, with two screens: the neighbourhood (find a system, pick the jumps, and see the
 * map around it) and the whole universe. The header ends with the EVE Online login.
 */
export function AppPage() {
  const { t } = useTranslation();
  const [view, setView] = useState<AppView>("neighborhood");
  const [text, setText] = useState("");
  // `pick` counts the picks, so picking the same system again (after an error) loads again.
  const [centre, setCentre] = useState<{ id: number; pick: number } | null>(null);
  const [jumps, setJumps] = useState(NEIGHBORHOOD_DEFAULT_JUMPS);
  const pickCentre = (id: number) => {
    setCentre((previous) => ({ id, pick: (previous?.pick ?? 0) + 1 }));
  };
  // A search pick in the universe view centres the universe map there (a new object each time).
  const [found, setFound] = useState<{ id: number } | null>(null);

  // The server trims and collapses spaces too; doing it here keeps one request per search.
  // A search needs no retry counter: changing the text changes the key, and going back loads again.
  const query = text.trim().replace(/\s+/g, " ");
  const search = useApiResult(query.length >= SYSTEM_SEARCH_MIN_LENGTH ? query : null, (api) =>
    api.searchSystems(query),
  );
  const neighborhood = useApiResult(
    centre === null ? null : `${String(centre.id)}/${String(jumps)}/${String(centre.pick)}`,
    (api) => api.neighborhood(centre?.id ?? 0, jumps),
  );
  // The universe screen, and the footer line (left out while it loads or after a failure).
  const universe = useUniverse();
  const auth = useAuth();
  const loginFailed = useLoginFailed();
  // One message at a time, below the header: a failed login (from the address) or log out.
  const [notice, setNotice] = useState<"auth.failed" | "auth.logoutFailed" | null>(
    loginFailed ? "auth.failed" : null,
  );
  // Where the focus goes when the message closes (its button goes away with it).
  const title = useRef<HTMLHeadingElement>(null);

  return (
    <AppShellTemplate
      header={
        <>
          <h1 ref={title} className={styles.title} tabIndex={-1}>
            {t("app.title")}
          </h1>
          <ViewSwitch value={view} onChange={setView} />
          {/* In both views: in the universe view it is the keyboard path to a system. */}
          <SystemSearch
            text={text}
            onTextChange={setText}
            result={search}
            onPick={(system) => {
              pickCentre(system.id);
              setText("");
              // J-space is not on the universe map: the neighbourhood view says so instead.
              if (view === "universe" && system.securityBand === "wormhole") {
                setView("neighborhood");
              } else if (view === "universe") {
                setFound({ id: system.id });
              }
            }}
          />
          {view === "neighborhood" && <JumpSelect value={jumps} onChange={setJumps} />}
          <AccountStatus
            state={auth.state}
            loggingOut={auth.loggingOut}
            onLogOut={async () => {
              setNotice(null);
              const ok = await auth.logOut();
              if (!ok) setNotice("auth.logoutFailed");
              return ok;
            }}
          />
          {notice !== null && (
            <DismissibleNotice
              message={t(notice)}
              onDismiss={() => {
                setNotice(null);
                title.current?.focus();
              }}
            />
          )}
        </>
      }
      footer={
        <>
          <p className={styles.notice}>
            <Trans i18nKey="footer.license" components={{ license: <a href={LICENSE_URL} /> }} />
          </p>
          {universe.status === "ok" && (
            <p className={styles.notice}>
              {t("footer.mapData", { build: String(universe.value.sde.buildNumber) })}
            </p>
          )}
        </>
      }
    >
      {view === "neighborhood" && (
        <NeighborhoodPanel result={neighborhood} jumps={jumps} onPick={pickCentre} />
      )}
      {/* Kept mounted and only hidden, so its zoom stays across view switches; plainer than
          lifting the zoom into this page. `hidden` also takes it out of the Tab order and the
          accessibility tree. */}
      <div className={styles.universe} hidden={view !== "universe"}>
        <UniverseMap
          universe={universe}
          selected={centre?.id ?? null}
          centreOn={found}
          onPick={(id) => {
            pickCentre(id);
            setView("neighborhood");
          }}
        />
      </div>
    </AppShellTemplate>
  );
}
