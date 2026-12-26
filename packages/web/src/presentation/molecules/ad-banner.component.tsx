import { useEffect, useState } from "react";
import type { Ads, AdUnit } from "../../application/ads.port";
import copy from "../../locales/en/landing.json";
import { Button } from "../atoms/button.component";
import { Text } from "../atoms/text.component";
import styles from "./ad-banner.module.scss";

/** The one ad of the home page (ADR 0033). */
export function AdBanner({ ads }: { readonly ads: Ads }) {
  const [unit, setUnit] = useState<AdUnit | null>(null);
  useEffect(() => {
    void ads.load().then(setUnit);
  }, [ads]);
  return unit === null ? null : <FilledAd ads={ads} unit={unit} />;
}

/** Mounted once for each ad: Google fills the element, and React leaves it alone. */
function FilledAd({ ads, unit }: { readonly ads: Ads; readonly unit: AdUnit }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    ads.fill(unit);
    ads.whenReady(() => {
      setReady(true);
    });
  }, [ads, unit]);
  return (
    <aside className={styles.ad} aria-label={copy.ad}>
      <div className={styles.place}>
        <Text size="small" tone="muted">
          {copy.ad}
        </Text>
        <ins
          className={`adsbygoogle ${styles.unit ?? ""}`}
          data-ad-client={unit.client}
          data-ad-slot={unit.slot}
          data-ad-format="auto"
          data-full-width-responsive="false"
        />
      </div>
      {ready && (
        <Button variant="quiet" onClick={ads.askAgain}>
          {copy.adPrivacy}
        </Button>
      )}
    </aside>
  );
}
