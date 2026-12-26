import { afterEach, describe, expect, it } from "vitest";
import { GoogleAdsClient } from "./google-ads.client";

const scripts = () =>
  document.head.querySelectorAll<HTMLScriptElement>('script[src*="googlesyndication"]');
const client = (setting?: string) => new GoogleAdsClient(() => Promise.resolve(setting));

describe("GoogleAdsClient", () => {
  afterEach(() => {
    delete window.adsbygoogle;
    scripts().forEach((script) => {
      script.remove();
    });
  });

  it("reads the account and the ad unit from the setting", async () => {
    expect(await client("ca-pub-1/2").load()).toEqual({ client: "ca-pub-1", slot: "2" });
  });

  it.each([undefined, "", "ca-pub-1", "pub-1/2", "ca-pub-1/2&x=1"])(
    "shows no ads for %j",
    async (setting) => {
      expect(await client(setting).load()).toBeNull();
      expect(scripts()).toHaveLength(0);
    },
  );

  it("loads the script once and asks only for ads that are not personalized", () => {
    const ads = client();
    ads.fill({ client: "ca-pub-1", slot: "2" });
    ads.fill({ client: "ca-pub-1", slot: "2" });
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0]?.src).toMatch(/adsbygoogle\.js\?client=ca-pub-1$/);
    expect(window.adsbygoogle).toHaveLength(2);
    expect(window.adsbygoogle?.requestNonPersonalizedAds).toBe(1);
  });
});
