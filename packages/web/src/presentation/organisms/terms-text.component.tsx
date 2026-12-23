import { TERMS_VERSION } from "@yomawari/shared/terms";
import copy from "../../locales/en/terms.json";
import { Heading } from "../atoms/heading.component";
import { Text } from "../atoms/text.component";
import styles from "./terms-text.module.scss";

const DISCUSSIONS_URL = "https://github.com/4moda/yomawari/discussions";

/** The whole terms of use with their title, on the about page. */
export function TermsText() {
  return (
    <section className={styles.terms}>
      <div>
        <Heading as="h2" size="title">
          {copy.title}
        </Heading>
        <TermsVersion />
      </div>
      <TermsSections />
    </section>
  );
}

export function TermsVersion() {
  return (
    <Text size="medium" tone="muted">
      {copy.version} {TERMS_VERSION}
    </Text>
  );
}

/** What the terms say, for a place that shows the title itself. */
export function TermsSections() {
  return (
    <div className={styles.terms}>
      {copy.sections.map(({ heading, text }) => (
        <section key={heading} className={styles.section}>
          <Heading as="h3" size="section">
            {heading}
          </Heading>
          {text.map((paragraph) => (
            <Text key={paragraph}>{paragraph}</Text>
          ))}
        </section>
      ))}
      <section className={styles.section}>
        <Heading as="h3" size="section">
          {copy.contact.heading}
        </Heading>
        <Text>{copy.contact.text}</Text>
        <Text>
          <a href={DISCUSSIONS_URL} target="_blank" rel="noopener noreferrer">
            {copy.contact.link}
          </a>
        </Text>
      </section>
    </div>
  );
}
