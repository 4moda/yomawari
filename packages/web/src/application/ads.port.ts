/** One place for an ad: whose account it belongs to and which ad unit is shown there. */
export interface AdUnit {
  readonly client: string;
  readonly slot: string;
}

/** The ad of the home page (ADR 0033). */
export interface Ads {
  /** Null when the site shows no ads. */
  readonly load: () => Promise<AdUnit | null>;
  /** Fills the newest `<ins class="adsbygoogle">`. Google asks for consent first where it must. */
  readonly fill: (unit: AdUnit) => void;
  /** Calls back once `askAgain` works; never when Google's script does not load. */
  readonly whenReady: (callback: () => void) => void;
  /** Shows Google's question about ads again, so that the visitor can change the answer. */
  readonly askAgain: () => void;
}
