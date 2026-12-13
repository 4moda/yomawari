import { z } from "zod";
import { injectable } from "../../di/injectable";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import type {
  CharacterNameSource,
  NamedCharacter,
} from "../../application/intel/character-name-source.port";

/** ESI endpoint that finds the ids of exact names. */
export const ESI_IDS_URL = "https://esi.evetech.net/latest/universe/ids/";
/** The most names asked in one request. */
export const ESI_IDS_BATCH_SIZE = 150;
/** No character name is longer (24, a space and a family name of 12). */
const NAME_MAX_LENGTH = 37;

const USER_AGENT = "yomawari";
const TIMEOUT_MS = 3_000;
/** A call starts no more requests after this long, so that a sender is not kept waiting. */
export const ESI_IDS_BUDGET_MS = 5_000;
/** How long nothing is asked after a failed request, unless ESI says how long. */
export const ESI_IDS_PAUSE_MS = 60_000;
/** Phrases remembered; all are forgotten when there are too many. */
const CACHE_MAX_PHRASES = 50_000;

const esiIdsSchema = z.object({
  characters: z.array(z.object({ id: z.int().positive(), name: z.string().min(1) })).optional(),
});

/**
 * ESI `POST /universe/ids/` for the characters among the phrases of intel lines, with an in-memory
 * cache that keeps the misses too, so that a phrase is asked once. A phrase already being asked for
 * is waited for. After a failed request nothing is asked for a while. The phrases are parts of chat
 * lines, so they are never logged or written to disk.
 */
@injectable()
export class EsiCharacterNamesClient implements CharacterNameSource {
  /** By the phrase in lower case; null: no character has that name. */
  private readonly cache = new Map<string, NamedCharacter | null>();
  private readonly pending = new Map<string, Promise<void>>();
  private pausedUntil = 0;

  /** `fetchFn` and `now` can be replaced in specs so no request reaches ESI. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => number = Date.now,
  ) {}

  async resolveCharacters(
    phrases: readonly string[],
  ): Promise<ReadonlyMap<string, NamedCharacter>> {
    const wanted = new Map<string, string>();
    for (const phrase of phrases) {
      if (phrase.length <= NAME_MAX_LENGTH) wanted.set(phrase.toLowerCase(), phrase);
    }

    const unasked = new Map<string, string>();
    const waits = new Set<Promise<void>>();
    for (const [key, phrase] of wanted) {
      const underWay = this.pending.get(key);
      if (underWay !== undefined) waits.add(underWay);
      else if (!this.cache.has(key)) unasked.set(key, phrase);
    }
    if (unasked.size > 0) {
      const load = this.load([...unasked.values()]).finally(() => {
        for (const key of unasked.keys()) this.pending.delete(key);
      });
      for (const key of unasked.keys()) this.pending.set(key, load);
      waits.add(load);
    }
    await Promise.all(waits);

    const result = new Map<string, NamedCharacter>();
    for (const key of wanted.keys()) {
      const character = this.cache.get(key);
      if (character) result.set(key, character);
    }
    return result;
  }

  private async load(phrases: readonly string[]): Promise<void> {
    const started = this.now();
    for (let offset = 0; offset < phrases.length; offset += ESI_IDS_BATCH_SIZE) {
      const time = this.now();
      if (time < this.pausedUntil || time - started >= ESI_IDS_BUDGET_MS) return;
      await this.ask(phrases.slice(offset, offset + ESI_IDS_BATCH_SIZE));
    }
  }

  private async ask(batch: readonly string[]): Promise<void> {
    try {
      const response = await this.fetchFn(ESI_IDS_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
        },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        const seconds = Number(
          response.headers.get("retry-after") ??
            response.headers.get("x-esi-error-limit-reset") ??
            NaN,
        );
        this.pause(seconds > 0 ? seconds * 1000 : ESI_IDS_PAUSE_MS);
        console.warn(`ESI /universe/ids/ answered ${String(response.status)}`);
        return;
      }
      const { characters = [] } = esiIdsSchema.parse(await response.json());
      if (this.cache.size >= CACHE_MAX_PHRASES) this.cache.clear();
      for (const phrase of batch) this.cache.set(phrase.toLowerCase(), null);
      for (const { id, name } of characters) {
        this.cache.set(name.toLowerCase(), { id: toCharacterId(id), name });
      }
    } catch (error) {
      this.pause(ESI_IDS_PAUSE_MS);
      // The name of the error only: its message could quote what was sent or answered.
      console.warn(
        `Could not ask ESI for character ids: ${error instanceof Error ? error.name : "unknown"}`,
      );
    }
  }

  private pause(ms: number): void {
    this.pausedUntil = this.now() + ms;
  }
}
