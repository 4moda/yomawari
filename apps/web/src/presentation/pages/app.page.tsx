import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { NEIGHBORHOOD_DEFAULT_JUMPS, SYSTEM_SEARCH_MIN_LENGTH } from "@yomawari/shared/map";
import { JumpSelect } from "../atoms/jump-select.component";
import { useApiResult } from "../hooks/use-api-result.hook";
import { useUniverse } from "../hooks/use-universe.hook";
import { SystemSearch } from "../molecules/system-search.component";
import { NeighborhoodPanel } from "../organisms/neighborhood-panel.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./app.module.scss";

const LICENSE_URL = "https://developers.eveonline.com/license-agreement";

/** The map page: find a system, pick the jumps, and see the map around it. */
export function AppPage() {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  // `pick` counts the picks, so picking the same system again (after an error) loads again.
  const [centre, setCentre] = useState<{ id: number; pick: number } | null>(null);
  const [jumps, setJumps] = useState(NEIGHBORHOOD_DEFAULT_JUMPS);
  const pickCentre = (id: number) => {
    setCentre((previous) => ({ id, pick: (previous?.pick ?? 0) + 1 }));
  };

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
  // Only for the footer line for now; nothing is shown while it loads or after a failure.
  const universe = useUniverse();

  return (
    <AppShellTemplate
      header={
        <>
          <h1 className={styles.title}>{t("app.title")}</h1>
          <SystemSearch
            text={text}
            onTextChange={setText}
            result={search}
            onPick={(system) => {
              pickCentre(system.id);
              setText("");
            }}
          />
          <JumpSelect value={jumps} onChange={setJumps} />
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
      <NeighborhoodPanel result={neighborhood} jumps={jumps} onPick={pickCentre} />
    </AppShellTemplate>
  );
}
