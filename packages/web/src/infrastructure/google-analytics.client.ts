import type {
  Analytics,
  AnalyticsAction,
  AnalyticsChoice,
  AnalyticsProblem,
} from "../application/analytics.port";

const KEY = "yomawari.analytics";
const EVE_LOGIN = "https://login.eveonline.com";

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

/** Google's snippet: gtag.js reads the `arguments` object itself, not an array. */
const gtag: (...command: unknown[]) => void = function () {
  // eslint-disable-next-line prefer-rest-params
  (window.dataLayer ??= []).push(arguments);
};

/** The site the visitor came from, without the page; "" for none, this site or the EVE login. */
function cameFrom(): string {
  if (document.referrer === "") return "";
  const { origin } = new URL(document.referrer);
  return origin === window.location.origin || origin === EVE_LOGIN ? "" : `${origin}/`;
}

/**
 * Google Analytics 4 (ADR 0032). Its script is loaded only after the visitor allowed it, and only
 * where the server gives a measurement ID: elsewhere the answer is kept, but nothing is sent.
 */
export class GoogleAnalyticsClient implements Analytics {
  private answer: AnalyticsChoice;
  private measurementId: string | null = null;
  private loaded = false;
  private readonly problems = new Set<AnalyticsProblem>();
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.answer = this.read();
    // Another tab of this browser changed the answer (a null key: it cleared everything).
    window.addEventListener("storage", ({ key }) => {
      if (key === KEY || key === null) this.change(this.read());
    });
    this.apply();
  }

  readonly configure = (measurementId: string | undefined): void => {
    // It becomes a part of the script's address.
    if (this.measurementId !== null || !/^G-[A-Z0-9]+$/.test(measurementId ?? "")) return;
    this.measurementId = measurementId ?? null;
    this.apply();
  };

  readonly choice = (): AnalyticsChoice => this.answer;

  readonly choose = (choice: "allowed" | "refused"): void => {
    try {
      window.localStorage.setItem(KEY, choice);
    } catch {
      // Holds until the page is closed.
    }
    this.change(choice);
  };

  readonly forget = (): void => {
    try {
      window.localStorage.removeItem(KEY);
    } catch {
      // Nothing was kept.
    }
    this.change(null);
  };

  readonly count = (action: AnalyticsAction): void => {
    this.send(action);
  };

  readonly countProblem = (problem: AnalyticsProblem): void => {
    if (this.problems.has(problem)) return;
    if (this.send("exception", { description: problem, fatal: problem === "crash" })) {
      this.problems.add(problem);
    }
  };

  readonly subscribe = (onChange: () => void): (() => void) => {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
    };
  };

  /** False when the visitor or the site does not allow it: then nothing is even queued. */
  private send(event: string, details?: object): boolean {
    if (this.measurementId === null || this.answer !== "allowed") return false;
    gtag("event", event, details);
    return true;
  }

  private read(): AnalyticsChoice {
    try {
      const kept = window.localStorage.getItem(KEY);
      return kept === "allowed" || kept === "refused" ? kept : null;
    } catch {
      return null;
    }
  }

  private change(answer: AnalyticsChoice): void {
    if (answer === this.answer) return;
    this.answer = answer;
    this.apply();
    for (const listener of this.listeners) listener();
  }

  private apply(): void {
    const allowed = this.answer === "allowed";
    // Also without an ID: an earlier page may have left them.
    if (!allowed) this.deleteCookies();
    if (this.measurementId === null) return;
    // Google's switch: while true, gtag.js sends nothing and sets no cookies.
    Reflect.set(window, `ga-disable-${this.measurementId}`, !allowed);
    if (allowed) this.load(this.measurementId);
  }

  private load(measurementId: string): void {
    if (this.loaded) return;
    this.loaded = true;
    gtag("consent", "default", {
      analytics_storage: "granted",
      // The same answer allows the cookies of the ad on the home page (ADR 0033).
      ad_storage: "granted",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    // `set` before `js`: gtag.js starts measuring by itself, before it reads the options of `config`.
    gtag("set", {
      // Without the query and the hash. These two values go with every event.
      page_location: window.location.origin + window.location.pathname,
      page_referrer: cameFrom(),
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      // For this host only, not for all of evetool.space.
      cookie_domain: "none",
    });
    gtag("js", new Date());
    gtag("config", measurementId);
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
    document.head.append(script);
  }

  /** Also those of the ad on the home page, which Google may set for the whole domain. */
  private deleteCookies(): void {
    const domain = window.location.hostname.split(".").slice(-2).join(".");
    for (const cookie of document.cookie.split("; ")) {
      const name = cookie.split("=")[0] ?? "";
      if (!/^(_ga(_|$)|__(gads|gpi|eoi)$)/.test(name)) continue;
      document.cookie = `${name}=; Max-Age=0; Path=/`;
      document.cookie = `${name}=; Max-Age=0; Path=/; Domain=${domain}`;
    }
  }
}
