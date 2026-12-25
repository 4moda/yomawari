import { useTranslation } from "react-i18next";
import { Button } from "../atoms/button.component";
import { Text } from "../atoms/text.component";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useAnalytics, useAnalyticsChoice } from "../providers/analytics.provider";
import styles from "./analytics-notice.module.scss";

/** Asks once whether visits may be counted. It stays at the bottom of the page and blocks nothing. */
export function AnalyticsNotice() {
  const { t } = useTranslation();
  const analytics = useAnalytics();
  const choice = useAnalyticsChoice();
  if (analytics === null || choice !== null) return null;
  return (
    <section className={styles.notice} aria-label={t("analytics.cookies")}>
      <div className={styles.text}>
        <Text size="medium">
          {t("analytics.ask")} <a href={`/map${PAGE_HASH.about}`}>{t("analytics.details")}</a>
        </Text>
      </div>
      {/* Side by side, one click each: consent counts only when refusing is as easy. */}
      <div className={styles.buttons}>
        <Button
          onClick={() => {
            analytics.choose("refused");
          }}
        >
          {t("analytics.refuse")}
        </Button>
        <Button
          variant="primary"
          onClick={() => {
            analytics.choose("allowed");
          }}
        >
          {t("analytics.allow")}
        </Button>
      </div>
    </section>
  );
}
