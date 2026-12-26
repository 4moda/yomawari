import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleAdsClient } from "./google-ads.client";

const scripts = () =>
  document.head.querySelectorAll<HTMLScriptElement>('script[src*="googlesyndication"]');
const client = (setting?: string, personalized = false) =>
  new GoogleAdsClient(
    () => Promise.resolve(setting),
    () => personalized,
  );

describe("GoogleAdsClient", () => {
  afterEach(() => {
    delete window.adsbygoogle;
    delete window.googlefc;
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

  it("loads the script once and asks for one ad each time", () => {
    const ads = client();
    ads.fill({ client: "ca-pub-1", slot: "2" });
    ads.fill({ client: "ca-pub-1", slot: "2" });
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0]?.src).toMatch(/adsbygoogle\.js\?client=ca-pub-1$/);
    expect(window.adsbygoogle).toHaveLength(2);
  });

  it.each([
    [true, 0],
    [false, 1],
  ])("when personalized ads are allowed: %j, asks Google with %i", (allowed, value) => {
    client("", allowed).fill({ client: "ca-pub-1", slot: "2" });
    expect(window.adsbygoogle?.requestNonPersonalizedAds).toBe(value);
  });

  it("asks again through Google's queue", () => {
    const ads = client();
    const ready = vi.fn();
    ads.whenReady(ready);
    ads.askAgain();
    const show = vi.fn();
    // What Google's script does once it is there.
    const waiting = window.googlefc?.callbackQueue as unknown as { CONSENT_API_READY(): void }[];
    window.googlefc = { ...window.googlefc, showRevocationMessage: show };
    waiting.forEach((callback) => {
      callback.CONSENT_API_READY();
    });
    expect(ready).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledOnce();
  });
});
