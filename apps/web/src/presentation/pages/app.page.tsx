import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { NEIGHBORHOOD_DEFAULT_JUMPS, SYSTEM_SEARCH_MIN_LENGTH } from "@yomawari/shared/map";
import { JumpSelect } from "../atoms/jump-select.component";
import { useApiResult } from "../hooks/use-api-result.hook";
import { SystemSearch } from "../molecules/system-search.component";
import { NeighborhoodPanel } from "../organisms/neighborhood-panel.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./app.module.scss";

const LICENSE_URL = "https://developers.eveonline.com/license-agreement";

/** The map page: find a system, pick the jumps, and see the map around it. */
export function AppPage() {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [centre, setCentre] = useState<number | null>(null);
  const [jumps, setJumps] = useState(NEIGHBORHOOD_DEFAULT_JUMPS);

  // The server trims and collapses spaces too; doing it here keeps one request per search.
  const query = text.trim().replace(/\s+/g, " ");
  const search = useApiResult(query.length >= SYSTEM_SEARCH_MIN_LENGTH ? query : null, (api) =>
    api.searchSystems(query),
  );
  const neighborhood = useApiResult(
    centre === null ? null : `${String(centre)}/${String(jumps)}`,
    (api) => api.neighborhood(centre ?? 0, jumps),
  );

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
              setCentre(system.id);
              setText("");
            }}
          />
          <JumpSelect value={jumps} onChange={setJumps} />
        </>
      }
      footer={
        <>
          <p className={styles.notice}>{t("footer.trademarks")}</p>
          <p className={styles.notice}>
            <Trans i18nKey="footer.license" components={{ license: <a href={LICENSE_URL} /> }} />
          </p>
        </>
      }
    >
      <NeighborhoodPanel result={neighborhood} jumps={jumps} />
    </AppShellTemplate>
  );
}
