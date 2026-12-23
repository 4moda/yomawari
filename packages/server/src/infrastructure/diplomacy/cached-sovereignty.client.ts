import type { SovereigntySource } from "../../application/diplomacy/sovereignty-source.port";
import type { Sovereignty } from "@yomawari/shared/domain/diplomacy/sovereignty.entity";

const CACHE_MS = 5 * 60_000;

/** Keeps an answer for a few minutes, so a warm Lambda does not read the file for every sync. */
export class CachedSovereigntyClient implements SovereigntySource {
  private cache: { readonly value: readonly Sovereignty[]; readonly expiresAtMs: number } | null =
    null;

  constructor(
    private readonly read: () => Promise<readonly Sovereignty[]>,
    private readonly now: () => number = Date.now,
  ) {}

  async fetchSovereigntyMap(): Promise<readonly Sovereignty[]> {
    if (this.cache === null || this.now() >= this.cache.expiresAtMs) {
      const value = await this.read();
      this.cache = { value, expiresAtMs: this.now() + CACHE_MS };
    }
    return this.cache.value;
  }
}
