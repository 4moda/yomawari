/** One place for an ad: whose account it belongs to and which ad unit is shown there. */
export interface AdUnit {
  readonly client: string;
  readonly slot: string;
}

/** The ad of the home page (ADR 0033). */
export interface Ads {
  /** Null when the site shows no ads. Asked only after the visitor allowed them. */
  readonly load: () => Promise<AdUnit | null>;
  /** Fills the newest `<ins class="adsbygoogle">` of the page. */
  readonly fill: (unit: AdUnit) => void;
}
