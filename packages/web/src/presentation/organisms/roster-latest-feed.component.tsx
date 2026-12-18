import type { AuthSession } from "@yomawari/shared/auth";
import type { UniverseFile } from "@yomawari/shared/universe";
import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { AuthApi } from "../../application/auth-api.port";
import type { LatestSnapshotSource } from "../../application/latest-snapshot.port";
import { useOwnWindow } from "../hooks/use-own-window.hook";
import { useRosterFeedLifetime } from "../hooks/use-roster-feed-lifetime.hook";
import { LocalLatestSnapshot, type SnapshotCharacterView } from "./local-latest-snapshot.component";
import type { RosterIntelMirror } from "./roster-intel-preview.component";
import styles from "./local-latest-snapshot.module.scss";

export function RosterLatestFeed({
  api,
  intelMirror,
  session,
  generation,
  suspended,
  source,
  universe,
  onlineLocations,
}: {
  readonly api: AuthApi;
  readonly intelMirror: RosterIntelMirror | null;
  readonly session: AuthSession;
  readonly generation: number;
  readonly suspended: boolean;
  readonly source: LatestSnapshotSource;
  readonly universe: UniverseFile | null;
  readonly onlineLocations: SnapshotCharacterView["onlineLocations"];
}) {
  const { t } = useTranslation();
  const { window: own, open, close } = useOwnWindow(t("feed.window.title"));
  const { verified, mayPublish } = useRosterFeedLifetime(
    api,
    session,
    generation,
    own,
    close,
    suspended,
  );
  const [blocked, setBlocked] = useState(false);
  const [view, setView] = useState<{
    readonly generation: number;
    readonly characterId: number | null;
  }>();
  const trigger = useRef<HTMLButtonElement>(null);

  function returnHere() {
    close();
    // Show the opener's control before restoring keyboard focus.
    window.requestAnimationFrame(() => trigger.current?.focus());
  }

  function outlet(contents: ReactNode) {
    if (own !== null && !own.closed) {
      return createPortal(
        <main className={styles.detachedWindow}>
          <button type="button" onClick={returnHere} autoFocus>
            {t("feed.window.close")}
          </button>
          {verified && intelMirror !== null && (
            <div role="status">
              {intelMirror.ownerHidden ? (
                <p>{t("auth.rosterIntelOwnerHidden")}</p>
              ) : (
                intelMirror.rows.map(({ eventId, text }) => <p key={eventId}>{text}</p>)
              )}
            </div>
          )}
          {contents}
        </main>,
        own.document.body,
      );
    }
    return contents;
  }

  return (
    <>
      {own === null ? (
        <button
          ref={trigger}
          type="button"
          disabled={!verified}
          onClick={() => {
            void open().then((opened) => {
              setBlocked(!opened);
            });
          }}
        >
          {t("feed.window.open")}
        </button>
      ) : (
        <p>
          {t("feed.window.detached")}{" "}
          <button type="button" onClick={returnHere}>
            {t("feed.window.close")}
          </button>
        </p>
      )}
      {blocked && <p role="status">{t("feed.window.blocked")}</p>}
      {verified ? (
        <LocalLatestSnapshot
          key={generation}
          source={source}
          universe={universe}
          playerSystemId={
            onlineLocations.find(({ characterId }) => session.characterId === characterId)
              ?.systemId ?? null
          }
          characterView={{
            api,
            activeCharacterId: session.characterId,
            viewedCharacterId: view?.generation === generation ? view.characterId : null,
            onViewCharacter: (characterId) => {
              setView({ generation, characterId });
            },
            onlineLocations,
          }}
          mayPublish={mayPublish}
          outlet={outlet}
        />
      ) : (
        outlet(<p role="status">{t("auth.switchSnapshotPaused")}</p>)
      )}
    </>
  );
}
