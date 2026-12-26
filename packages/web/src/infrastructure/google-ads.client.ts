import type { Ads, AdUnit } from "../application/ads.port";

declare global {
  interface Window {
    adsbygoogle?: object[] & { requestNonPersonalizedAds?: 1 };
  }
}

/** Google AdSense (ADR 0033). The setting is `ca-pub-…/<slot>`, like "ca-pub-1/2". */
export class GoogleAdsClient implements Ads {
  constructor(private readonly loadSetting: () => Promise<string | undefined>) {}

  readonly load = async (): Promise<AdUnit | null> => {
    const [, client, slot] = /^(ca-pub-\d+)\/(\d+)$/.exec((await this.loadSetting()) ?? "") ?? [];
    return client === undefined || slot === undefined ? null : { client, slot };
  };

  readonly fill = ({ client }: AdUnit): void => {
    if (window.adsbygoogle === undefined) {
      const script = document.createElement("script");
      script.async = true;
      script.crossOrigin = "anonymous";
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${client}`;
      document.head.append(script);
    }
    const queue = (window.adsbygoogle ??= []);
    // Before the first request. Personalized ads would need a consent dialog certified by Google.
    queue.requestNonPersonalizedAds = 1;
    queue.push({});
  };
}
