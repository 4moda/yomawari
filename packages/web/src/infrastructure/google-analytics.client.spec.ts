import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleAnalyticsClient } from "./google-analytics.client";

const ID = "G-TEST";
const scripts = () => document.head.querySelectorAll('script[src*="googletagmanager"]');
const disabled = () => Reflect.get(window, `ga-disable-${ID}`) as unknown;
const commands = () =>
  (window.dataLayer ?? []).map((command) => Array.from<unknown>(command as IArguments));
const client = () => {
  const analytics = new GoogleAnalyticsClient();
  analytics.configure(ID);
  return analytics;
};
const cameFrom = (referrer: string) =>
  vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);

describe("GoogleAnalyticsClient", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/map?secret=1#/settings");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete window.dataLayer;
    scripts().forEach((script) => {
      script.remove();
    });
  });

  it("loads nothing from Google until the visitor allows it", () => {
    const analytics = client();
    expect(analytics.choice()).toBeNull();
    expect(scripts()).toHaveLength(0);

    analytics.choose("refused");
    expect(scripts()).toHaveLength(0);
    expect(disabled()).toBe(true);
    expect(client().choice()).toBe("refused");

    analytics.choose("allowed");
    expect(scripts()).toHaveLength(1);
    expect(disabled()).toBe(false);
  });

  it("sends the page without its query and hash, and only the origin of the site before", () => {
    cameFrom("https://forum.example.test/thread?user=1");
    client().choose("allowed");

    // The options come first: gtag.js does not wait for those of `config`.
    expect(commands().map(([name]) => name)).toEqual(["consent", "set", "js", "config"]);
    expect(commands()).toContainEqual([
      "set",
      expect.objectContaining({
        page_location: `${window.location.origin}/map`,
        page_referrer: "https://forum.example.test/",
        allow_google_signals: false,
        cookie_domain: "none",
      }),
    ]);
    expect(JSON.stringify(commands())).not.toMatch(/secret|settings|thread/);
  });

  it.each(["", "https://login.eveonline.com/v2/oauth/authorize?state=1", "SAME"])(
    "does not count %j as a site the visitor came from",
    (referrer) => {
      cameFrom(referrer === "SAME" ? `${window.location.origin}/` : referrer);
      client().choose("allowed");
      expect(commands()).toContainEqual(["set", expect.objectContaining({ page_referrer: "" })]);
    },
  );

  it("stops and deletes its cookies when the answer is taken back, here or in another tab", () => {
    const analytics = client();
    const changed = vi.fn();
    const unsubscribe = analytics.subscribe(changed);
    analytics.choose("allowed");
    document.cookie = "_ga=1; Path=/";
    document.cookie = "_ga_TEST=1; Path=/";
    document.cookie = "__gads=1; Path=/";
    document.cookie = "other=1; Path=/";

    localStorage.setItem("yomawari.analytics", "refused");
    window.dispatchEvent(new StorageEvent("storage", { key: "yomawari.analytics" }));
    expect(analytics.choice()).toBe("refused");
    expect(disabled()).toBe(true);
    expect(document.cookie).toBe("other=1");

    analytics.choose("allowed");
    analytics.forget();
    expect(analytics.choice()).toBeNull();
    expect(disabled()).toBe(true);
    expect(localStorage.getItem("yomawari.analytics")).toBeNull();
    // The script is not loaded a second time.
    expect(scripts()).toHaveLength(1);

    expect(changed).toHaveBeenCalledTimes(4);
    unsubscribe();
    analytics.choose("refused");
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it.each([undefined, "", "UA-1", "G-1&x=2"])(
    "keeps the answer but sends nothing with %j as the ID",
    (id) => {
      const analytics = new GoogleAnalyticsClient();
      analytics.configure(id);
      analytics.choose("allowed");
      analytics.count("login");
      expect(analytics.choice()).toBe("allowed");
      expect(scripts()).toHaveLength(0);
      expect(window.dataLayer).toBeUndefined();
    },
  );

  it("starts once the setting arrives, also after the answer", () => {
    const analytics = new GoogleAnalyticsClient();
    analytics.choose("allowed");
    expect(scripts()).toHaveLength(0);
    analytics.configure(ID);
    analytics.configure(ID);
    expect(scripts()).toHaveLength(1);
  });

  it("deletes left cookies without the setting too", () => {
    document.cookie = "_ga=1; Path=/";
    new GoogleAnalyticsClient().choose("refused");
    expect(document.cookie).not.toContain("_ga");
  });

  it("counts actions and problems only while allowed, and a problem once", () => {
    const analytics = client();
    const events = () => commands().filter(([name]) => name === "event");
    analytics.count("login");
    analytics.countProblem("map_load");
    expect(events()).toEqual([]);

    analytics.choose("allowed");
    analytics.count("login");
    analytics.countProblem("map_load");
    analytics.countProblem("map_load");
    analytics.countProblem("crash");
    expect(events()).toEqual([
      ["event", "login", undefined],
      ["event", "exception", { description: "map_load", fatal: false }],
      ["event", "exception", { description: "crash", fatal: true }],
    ]);
  });

  it("works for this page when the browser refuses storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const analytics = client();
    expect(analytics.choice()).toBeNull();
    analytics.choose("refused");
    expect(analytics.choice()).toBe("refused");
  });
});
