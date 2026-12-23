import { Trans, useTranslation } from "react-i18next";
import { Heading } from "../atoms/heading.component";
import { Text } from "../atoms/text.component";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useUniverse } from "../hooks/use-universe.hook";
import { TermsText } from "../organisms/terms-text.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./about.module.scss";

const ZKILLBOARD_URL = "https://zkillboard.com/";
const LICENSE_URL = "https://developers.eveonline.com/license-agreement";
/** Written by the build (build.license in vite.config.ts); the dev server has no such file. */
const THIRD_PARTY_LICENSES_URL = `${import.meta.env.BASE_URL}licenses.txt`;

/**
 * What yomawari is, the CCP notice that the EVE Developer License asks for (7.1) with the SDE
 * build of the map data, the licences of the open-source packages in the web page, and the terms.
 */
export function AboutPage() {
  const { t } = useTranslation();
  // The same load as the map's (loaded once per session); the line waits for it.
  const universe = useUniverse();

  return (
    <AppShellTemplate
      header={
        <>
          {/* Takes the focus when the page opens (tabindex -1: from code only). */}
          <Heading as="h1" size="title" tabIndex={-1}>
            {t("about.title")}
          </Heading>
          <Text as="span">
            <a href={PAGE_HASH.intel}>{t("about.back")}</a>
          </Text>
        </>
      }
    >
      <div className={styles.text}>
        <Text>{t("about.summary")}</Text>
        <section className={styles.section}>
          <Heading as="h2" size="section">
            {t("about.eveHeading")}
          </Heading>
          <Text>
            <Trans i18nKey="about.license" components={{ license: <a href={LICENSE_URL} /> }} />
          </Text>
          {universe.status === "ok" && (
            <Text>{t("about.mapData", { build: String(universe.value.sde.buildNumber) })}</Text>
          )}
          <Text>
            <Trans i18nKey="about.killmails" components={{ zkill: <a href={ZKILLBOARD_URL} /> }} />
          </Text>
        </section>
        <section className={styles.section}>
          <Heading as="h2" size="section">
            {t("about.openSourceHeading")}
          </Heading>
          <Text>
            <Trans
              i18nKey="about.openSource"
              components={{ list: <a href={THIRD_PARTY_LICENSES_URL} /> }}
            />
          </Text>
        </section>
        <TermsText />
      </div>
    </AppShellTemplate>
  );
}
