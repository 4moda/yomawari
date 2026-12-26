import { ArrowRight, BellRing, Cloud, Monitor, Maximize2, Orbit, Radio, Radar } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import copy from "../../locales/en/landing.json";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import preview from "./deck-preview.png";
import styles from "./landing.module.scss";

const subscribe = () => () => undefined;

export function LandingPage({
  autoOpen,
  saveAutoOpen,
  ad,
}: {
  readonly autoOpen: boolean;
  readonly saveAutoOpen: (enabled: boolean) => void;
  /** Left out of the static HTML: only the server knows whether the site has ads. */
  readonly ad?: ReactNode;
}) {
  // The static HTML has no access to this browser's preference.
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const [enabled, setEnabled] = useState(autoOpen);
  const [failed, setFailed] = useState(false);
  function changePreference(next: boolean) {
    try {
      saveAutoOpen(next);
      setEnabled(next);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  const launch = (
    <a className={styles.login} href="/map">
      {copy.launch} <ArrowRight aria-hidden="true" size={19} />
    </a>
  );
  const { t } = useTranslation();
  return (
    <div className={styles.landing}>
      <header className={styles.header}>
        <h1 tabIndex={-1} className={styles.title}>
          <img
            src={`${import.meta.env.BASE_URL}assets/intel-deck.svg`}
            width="36"
            height="36"
            alt=""
          />
          {t("app.title")}
        </h1>
        <nav>
          <a href="#features">{copy.features}</a>
          <a href="#faq">{copy.faq}</a>
          <a href={`/map${PAGE_HASH.about}`}>{t("app.about")}</a>
        </nav>
      </header>
      <main>
        <section className={styles.hero}>
          <div className={styles.category}>
            <Radar aria-hidden="true" size={18} />
            {copy.category}
          </div>
          <h2>
            {copy.headline} <span>{copy.highlight}</span>
          </h2>
          <p>{copy.intro}</p>
          <div className={styles.action}>
            {launch}
            <label className={styles.preference}>
              <input
                type="checkbox"
                disabled={!hydrated}
                checked={hydrated && enabled}
                onChange={(event) => {
                  changePreference(event.currentTarget.checked);
                }}
              />
              {copy.autoOpen}
            </label>
            {failed && <p role="alert">{copy.storageError}</p>}
          </div>
          <div className={styles.editions}>
            <div>
              <Cloud size={17} aria-hidden="true" />
              {copy.cloud}
            </div>
            <div>
              <Monitor size={17} aria-hidden="true" />
              {copy.local}
            </div>
          </div>
        </section>
        <figure className={styles.preview}>
          <a href={preview} aria-label={copy.preview}>
            <img src={preview} width="1280" height="720" alt={copy.alt} />
            <span>
              <Maximize2 aria-hidden="true" size={16} />
              {copy.preview}
            </span>
          </a>
          <figcaption>{copy.caption}</figcaption>
        </figure>
        <section id="features" className={styles.features} aria-label={copy.features}>
          <div>
            <Orbit aria-hidden="true" />
            <h2>{copy.map}</h2>
            <p>{copy.mapText}</p>
          </div>
          <div>
            <Radio aria-hidden="true" />
            <h2>{copy.feed}</h2>
            <p>{copy.feedText}</p>
          </div>
          <div>
            <BellRing aria-hidden="true" />
            <h2>{copy.alerts}</h2>
            <p>{copy.alertsText}</p>
          </div>
        </section>
        {ad}
        <section id="faq" className={styles.faq}>
          <h2>{copy.faq}</h2>
          <details>
            <summary>{copy.editions}</summary>
            <p>{copy.editionsText}</p>
          </details>
          <details>
            <summary>{copy.start}</summary>
            <p>{copy.startText}</p>
          </details>
          <details>
            <summary>{copy.privacy}</summary>
            <p>{copy.privacyText}</p>
          </details>
          <details>
            <summary>{copy.location}</summary>
            <p>{copy.locationText}</p>
          </details>
        </section>
        <div className={styles.action}>
          {launch}
          <a className={styles.repository} href="https://github.com/4moda/yomawari">
            {copy.repository} <ArrowRight size={15} aria-hidden="true" />
          </a>
        </div>
      </main>
    </div>
  );
}
