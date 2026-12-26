import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import ssoButton from "../../assets/eve-sso-login-black-large.png";
import { Heading } from "../atoms/heading.component";
import { HomeLink } from "../atoms/home-link.component";
import { StepList } from "../atoms/step-list.component";
import { Loading } from "../atoms/loading.component";
import { Text } from "../atoms/text.component";
import type { AuthState } from "../hooks/use-auth.hook";
import { loginStarted } from "../hooks/use-count-login.hook";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { AnalyticsNotice } from "../molecules/analytics-notice.component";
import { AppShellTemplate } from "../templates/app-shell.template";
import styles from "./login.module.scss";

interface LoginPageProps {
  readonly state: AuthState;
  readonly loginFailed: boolean;
  readonly dataDeleted: boolean;
  readonly loginLink: RefObject<HTMLAnchorElement | null>;
}

/** Shown in place of the map until someone is logged in: the login, and what comes after it. */
export function LoginPage({ state, loginFailed, dataDeleted, loginLink }: LoginPageProps) {
  const { t } = useTranslation();
  const messages = (
    <>
      {loginFailed && (
        <Text role="alert" tone="danger">
          {t("auth.failed")}
        </Text>
      )}
      {dataDeleted && <Text role="status">{t("savedData.done")}</Text>}
    </>
  );
  return (
    <AppShellTemplate
      header={
        <Heading as="h1" size="title" tabIndex={-1}>
          <HomeLink>{t("app.title")}</HomeLink>
        </Heading>
      }
    >
      <div className={styles.page}>
        {/* No card until it is known that a login is needed: most visitors go on to the map. */}
        {state.status === "ok" && state.value.loginAvailable ? (
          <section className={styles.card}>
            <div className={styles.title}>
              <img
                src={`${import.meta.env.BASE_URL}assets/intel-deck.svg`}
                width={32}
                height={32}
                alt=""
              />
              <Heading as="h2" size="title">
                {t("login.title")}
              </Heading>
            </div>
            {messages}
            {/* CCP asks for one of its own images (developers.eveonline.com, SSO). */}
            <a ref={loginLink} className={styles.sso} href={AUTH_LOGIN_PATH} onClick={loginStarted}>
              <img src={ssoButton} width={270} height={45} alt={t("auth.logIn")} />
            </a>
            <div className={styles.next}>
              <Heading as="h3" size="group">
                {t("login.next")}
              </Heading>
              <StepList
                steps={[
                  { text: t("login.allow") },
                  { text: t("login.terms") },
                  { text: t("guide.title") },
                ]}
              />
            </div>
            <div className={styles.part}>
              <Heading as="h3" size="group">
                {t("login.access")}
              </Heading>
              <Text as="div" size="medium" tone="muted">
                <ul className={styles.uses}>
                  <li>{t("login.location")}</li>
                  <li>{t("login.contacts")}</li>
                  <li>{t("login.gameClient")}</li>
                  <li>{t("login.structures")}</li>
                </ul>
              </Text>
            </div>
          </section>
        ) : (
          <>
            {messages}
            {state.status === "loading" && <Loading label={t("auth.checkingSession")} />}
            {state.status === "error" && <Text role="status">{t("auth.sessionCheckFailed")}</Text>}
            {state.status === "ok" && <Text>{t("auth.notConfigured")}</Text>}
          </>
        )}
        {/* The CCP notice is there, and the settings that link to it need a login. */}
        <div className={styles.about}>
          <Text>
            <a href={PAGE_HASH.about}>{t("app.about")}</a>
          </Text>
        </div>
        <AnalyticsNotice />
      </div>
    </AppShellTemplate>
  );
}
