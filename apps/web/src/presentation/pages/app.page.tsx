import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SYSTEM_SEARCH_MIN_LENGTH } from "@yomawari/shared/map";
import { DismissibleNotice } from "../atoms/dismissible-notice.component";
import { useApiResult } from "../hooks/use-api-result.hook";
import { useAuth } from "../hooks/use-auth.hook";
import { useJumpBridges } from "../hooks/use-jump-bridges.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useLoginFailed } from "../hooks/use-login-failed.hook";
import { useUniverse } from "../hooks/use-universe.hook";
import { AccountStatus } from "../molecules/account-status.component";
import { SystemSearch } from "../molecules/system-search.component";
import { UniverseMap } from "../organisms/universe-map.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./app.module.scss";

/**
 * The map page: the whole universe, with a search to find a system. The header ends with the EVE
 * Online login.
 */
export function AppPage() {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  // The selected system, ringed on the map (a click or a search pick); null for none.
  const [selected, setSelected] = useState<number | null>(null);
  // A search pick centres the map on the system (a new object each time, so the same one again too).
  const [found, setFound] = useState<{ id: number } | null>(null);

  // The server trims and collapses spaces too; doing it here keeps one request per search.
  // A search needs no retry counter: changing the text changes the key, and going back loads again.
  const query = text.trim().replace(/\s+/g, " ");
  const search = useApiResult(query.length >= SYSTEM_SEARCH_MIN_LENGTH ? query : null, (api) =>
    api.searchSystems(query),
  );
  const universe = useUniverse();
  const auth = useAuth();
  // The logged-in character's Ansiblex jump bridges, drawn on the map; none while logged out.
  const jumpBridges = useJumpBridges(
    auth.state.status === "ok" ? (auth.state.value.character?.id ?? null) : null,
  );
  const loginFailed = useLoginFailed();
  // One message at a time, below the header: a failed login (from the address), a failed log out,
  // or a search pick in J-space.
  const [notice, setNotice] = useState<
    "auth.failed" | "auth.logoutFailed" | "search.wormhole" | null
  >(loginFailed ? "auth.failed" : null);
  // Where the focus goes when the message closes (its button goes away with it).
  const title = useRef<HTMLHeadingElement>(null);

  return (
    <AppShellTemplate
      header={
        <>
          <h1 ref={title} className={styles.title} tabIndex={-1}>
            {t("app.title")}
          </h1>
          {/* The keyboard path to a system on the map. */}
          <SystemSearch
            text={text}
            onTextChange={setText}
            result={search}
            onPick={(system) => {
              setText("");
              if (system.securityBand === "wormhole") {
                // J-space is not on the universe map: say so, and leave no ring on another system.
                setSelected(null);
                setFound(null);
                setNotice("search.wormhole");
                return;
              }
              setSelected(system.id);
              setFound({ id: system.id });
              setNotice((previous) => (previous === "search.wormhole" ? null : previous));
            }}
          />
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
        // The CCP notice is on the about page; the EVE Developer License wants it kept (7.1).
        <a className={styles.link} href={PAGE_HASH.about}>
          {t("footer.about")}
        </a>
      }
    >
      <UniverseMap
        universe={universe}
        jumpBridges={jumpBridges}
        selected={selected}
        centreOn={found}
        onPick={(id) => {
          // The ring moves to the clicked system; the zoom and pan stay where they are.
          setSelected(id);
          setNotice((previous) => (previous === "search.wormhole" ? null : previous));
        }}
      />
    </AppShellTemplate>
  );
}
