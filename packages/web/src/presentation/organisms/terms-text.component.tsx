import { TERMS_VERSION } from "@yomawari/shared/terms";
import copy from "../../locales/en/terms.json";
import styles from "./terms-text.module.scss";

const DISCUSSIONS_URL = "https://github.com/4moda/yomawari/discussions";

/** The whole terms of use, on the consent page and the about page. */
export function TermsText() {
  return (
    <section className={styles.terms}>
      <h2 className={styles.title}>{copy.title}</h2>
      <p className={styles.version}>
        {copy.version} {TERMS_VERSION}
      </p>
      {copy.sections.map(({ heading, text }) => (
        <section key={heading}>
          <h3 className={styles.heading}>{heading}</h3>
          {text.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </section>
      ))}
      <section>
        <h3 className={styles.heading}>{copy.contact.heading}</h3>
        <p>{copy.contact.text}</p>
        <p>
          <a
            className={styles.link}
            href={DISCUSSIONS_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            {copy.contact.link}
          </a>
        </p>
      </section>
    </section>
  );
}
