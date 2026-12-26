import type { Ads, AdUnit } from "../application/ads.port";

interface ReadyCallback {
  readonly CONSENT_API_READY: () => void;
}

interface GoogleConsent {
  /** An array until Google's script takes it over. */
  callbackQueue?: Pick<ReadyCallback[], "push">;
  showRevocationMessage?: () => void;
}

declare global {
  interface Window {
    adsbygoogle?: object[] & { requestNonPersonalizedAds?: 0 | 1 };
    googlefc?: GoogleConsent;
  }
}

/**
 * Google AdSense (ADR 0033). The same script shows Google's consent message, which is set up in
 * AdSense under "Privacy & messaging". The setting is `ca-pub-…/<slot>`, like "ca-pub-1/2".
 */
export class GoogleAdsClient implements Ads {
  constructor(
    private readonly loadSetting: () => Promise<string | undefined>,
    /** Whether the visitor allowed ads chosen from earlier visits. */
    private readonly personalized: () => boolean,
  ) {}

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
    // Before the request. Where Google asks for consent itself, its answer limits this further.
    queue.requestNonPersonalizedAds = this.personalized() ? 0 : 1;
    queue.push({});
  };

  /** https://developers.google.com/funding-choices/fc-api-docs */
  readonly whenReady = (callback: () => void): void => {
    const consent = (window.googlefc ??= {});
    const queue: Pick<ReadyCallback[], "push"> = (consent.callbackQueue ??= []);
    queue.push({ CONSENT_API_READY: callback });
  };

  readonly askAgain = (): void => {
    this.whenReady(() => window.googlefc?.showRevocationMessage?.());
  };
}
