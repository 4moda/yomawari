import { createToken } from "../../di/token";

/** The tickers of corporations and alliances, which killmails and ESI's name lookup do not carry. */
export interface TickerSource {
  /**
   * The tickers known now, by corporation or alliance id (the two never share an id). It never
   * waits: what is not known yet is fetched for a later call, and left out until then.
   */
  knownTickers(
    corporationIds: readonly number[],
    allianceIds: readonly number[],
  ): ReadonlyMap<number, string>;

  /**
   * The same, but waits a few seconds at most for those not known yet: for an answer that is
   * asked for once and so cannot fill them in later. The caller can cut this wait short.
   */
  loadTickers(
    corporationIds: readonly number[],
    allianceIds: readonly number[],
    signal?: AbortSignal,
  ): Promise<ReadonlyMap<number, string>>;
}

export const TICKER_SOURCE_TOKEN = createToken<TickerSource>("activity.TickerSource");
