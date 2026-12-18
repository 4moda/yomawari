import { z } from "zod";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
  type ContactsSource,
  type FetchContactsInput,
} from "../../application/diplomacy/contacts-source.port";
import type {
  AllianceNames,
  AllianceSource,
} from "../../application/diplomacy/alliance-source.port";
import type { SovereigntySource } from "../../application/diplomacy/sovereignty-source.port";
import {
  createContactList,
  type ContactEntryInput,
  type ContactList,
  type ContactTargetKind,
} from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import {
  createSovereignty,
  type Sovereignty,
} from "@yomawari/shared/domain/diplomacy/sovereignty.entity";
import type { ViewerAffiliation } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import type { StandingSource } from "@yomawari/shared/domain/diplomacy/standing.value";

/** Base URL for CCP's EVE Swagger Interface (ESI). */
export const ESI_BASE_URL = "https://esi.evetech.net/latest";

/** Defensive cap on paginated contact fetches so a bogus `X-Pages` header cannot loop forever. */
export const ESI_CONTACTS_MAX_PAGES = 20;

const USER_AGENT = "yomawari";
const TIMEOUT_MS = 10_000;
const DEFAULT_PUBLIC_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_CONTACTS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const CONTACT_SCOPES = [
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
  ESI_SCOPE_ALLIANCE_CONTACTS,
] as const;

const PLAYER_CONTACT_TYPES = new Set<string>(["character", "corporation", "alliance"]);

const sovereigntyEntrySchema = z.object({
  system_id: z.number().int().positive(),
  alliance_id: z.number().int().positive().nullable().optional(),
  corporation_id: z.number().int().positive().nullable().optional(),
  faction_id: z.number().int().positive().nullable().optional(),
});

const sovereigntyMapSchema = z.array(sovereigntyEntrySchema);

const allianceSchema = z.object({ name: z.string().min(1), ticker: z.string().min(1) });

const characterPublicSchema = z.object({
  corporation_id: z.number().int().positive(),
  alliance_id: z.number().int().positive().nullable().optional(),
});

const esiContactSchema = z.object({
  contact_id: z.number().int().positive(),
  contact_type: z.string().min(1),
  standing: z.number(),
});

const esiContactListSchema = z.array(esiContactSchema);

const esiErrorBodySchema = z.object({ error: z.string() });

/** ESI returned a non-2xx status for a Diplomacy request. */
export class EsiDiplomacyError extends Error {
  override readonly name = "EsiDiplomacyError";

  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAtMs: number;
}

interface JsonResponse {
  readonly json: unknown;
  readonly headers: Headers;
}

interface ContactSourcePlan {
  readonly source: StandingSource;
  readonly path: string;
  readonly skipOnAuthError: boolean;
}

interface FetchedContactSource {
  readonly list: ContactList | null;
  readonly expiresAtMs: number;
}

/**
 * ESI anti-corruption layer for Diplomacy: fetches sovereignty, character affiliation, and
 * consented contact lists, validates every response with zod, translates into domain models, and
 * caches results in memory with in-flight deduplication.
 */
@injectable()
export class EsiDiplomacyClient implements SovereigntySource, ContactsSource, AllianceSource {
  /** Kept for good: an alliance is never renamed. A failure is forgotten, to be asked again. */
  private readonly alliances = new Map<number, Promise<AllianceNames>>();

  private sovereigntyCache: CacheEntry<readonly Sovereignty[]> | null = null;
  private sovereigntyInFlight: Promise<readonly Sovereignty[]> | null = null;

  private readonly affiliationCache = new Map<CharacterId, CacheEntry<ViewerAffiliation>>();
  private readonly affiliationInFlight = new Map<CharacterId, Promise<ViewerAffiliation>>();

  private readonly contactsCache = new Map<string, CacheEntry<readonly ContactList[]>>();
  private readonly contactsInFlight = new Map<string, Promise<readonly ContactList[]>>();

  /** `fetchFn` and `now` can be replaced in specs so no request reaches ESI. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
  ) {}

  fetchSovereigntyMap(): Promise<readonly Sovereignty[]> {
    const nowMs = this.now().getTime();
    if (this.sovereigntyCache !== null && nowMs < this.sovereigntyCache.expiresAtMs) {
      return Promise.resolve(this.sovereigntyCache.value);
    }
    if (this.sovereigntyInFlight !== null) {
      return this.sovereigntyInFlight;
    }

    const promise = this.loadSovereigntyMap().finally(() => {
      this.sovereigntyInFlight = null;
    });
    this.sovereigntyInFlight = promise;
    return promise;
  }

  fetchAlliance(allianceId: number): Promise<AllianceNames> {
    let names = this.alliances.get(allianceId);
    if (names === undefined) {
      names = this.getJson(`${ESI_BASE_URL}/alliances/${String(allianceId)}/`).then(({ json }) =>
        allianceSchema.parse(json),
      );
      this.alliances.set(allianceId, names);
      names.catch(() => this.alliances.delete(allianceId));
    }
    return names;
  }

  fetchAffiliation(characterId: CharacterId): Promise<ViewerAffiliation> {
    const nowMs = this.now().getTime();
    const cached = this.affiliationCache.get(characterId);
    if (cached !== undefined && nowMs < cached.expiresAtMs) {
      return Promise.resolve(cached.value);
    }
    const pending = this.affiliationInFlight.get(characterId);
    if (pending !== undefined) {
      return pending;
    }

    const promise = this.loadAffiliation(characterId).finally(() => {
      this.affiliationInFlight.delete(characterId);
    });
    this.affiliationInFlight.set(characterId, promise);
    return promise;
  }

  fetchContacts(input: FetchContactsInput): Promise<readonly ContactList[]> {
    const plans = this.buildContactPlans(input);
    if (plans.length === 0) {
      return Promise.resolve(Object.freeze([]));
    }

    const cacheKey = contactCacheKey(input);
    const nowMs = this.now().getTime();
    const cached = this.contactsCache.get(cacheKey);
    if (cached !== undefined && nowMs < cached.expiresAtMs) {
      return Promise.resolve(cached.value);
    }
    const pending = this.contactsInFlight.get(cacheKey);
    if (pending !== undefined) {
      return pending;
    }

    const promise = this.loadContacts(plans, input.accessToken, cacheKey).finally(() => {
      this.contactsInFlight.delete(cacheKey);
    });
    this.contactsInFlight.set(cacheKey, promise);
    return promise;
  }

  private async loadSovereigntyMap(): Promise<readonly Sovereignty[]> {
    const { json, headers } = await this.getJson(`${ESI_BASE_URL}/sovereignty/map/`);
    const entries = sovereigntyMapSchema.parse(json);
    const value = Object.freeze(
      entries.map((entry) =>
        createSovereignty({
          systemId: entry.system_id,
          allianceId: entry.alliance_id ?? null,
          corporationId: entry.corporation_id ?? null,
          factionId: entry.faction_id ?? null,
        }),
      ),
    );
    const nowMs = this.now().getTime();
    const expiresAtMs = parseExpiresMs(headers.get("expires"), nowMs, DEFAULT_PUBLIC_CACHE_TTL_MS);
    this.sovereigntyCache = expiresAtMs > nowMs ? { value, expiresAtMs } : null;
    return value;
  }

  private async loadAffiliation(characterId: CharacterId): Promise<ViewerAffiliation> {
    const { json, headers } = await this.getJson(
      `${ESI_BASE_URL}/characters/${String(characterId)}/`,
    );
    const parsed = characterPublicSchema.parse(json);
    const value: ViewerAffiliation = Object.freeze({
      corporationId: parsed.corporation_id,
      allianceId: parsed.alliance_id ?? null,
    });
    const nowMs = this.now().getTime();
    const expiresAtMs = parseExpiresMs(headers.get("expires"), nowMs, DEFAULT_PUBLIC_CACHE_TTL_MS);
    if (expiresAtMs > nowMs) {
      this.affiliationCache.set(characterId, { value, expiresAtMs });
    } else {
      this.affiliationCache.delete(characterId);
    }
    return value;
  }

  private buildContactPlans(input: FetchContactsInput): ContactSourcePlan[] {
    const granted = new Set(input.scopes);
    const plans: ContactSourcePlan[] = [];
    if (granted.has(ESI_SCOPE_CHAR_CONTACTS)) {
      plans.push({
        source: "character",
        path: `/characters/${String(input.characterId)}/contacts/`,
        skipOnAuthError: false,
      });
    }
    if (granted.has(ESI_SCOPE_CORP_CONTACTS) && input.affiliation.corporationId !== null) {
      plans.push({
        source: "corporation",
        path: `/corporations/${String(input.affiliation.corporationId)}/contacts/`,
        skipOnAuthError: true,
      });
    }
    if (granted.has(ESI_SCOPE_ALLIANCE_CONTACTS) && input.affiliation.allianceId !== null) {
      plans.push({
        source: "alliance",
        path: `/alliances/${String(input.affiliation.allianceId)}/contacts/`,
        skipOnAuthError: true,
      });
    }
    return plans;
  }

  private async loadContacts(
    plans: readonly ContactSourcePlan[],
    accessToken: string,
    cacheKey: string,
  ): Promise<readonly ContactList[]> {
    const results = await Promise.all(
      plans.map((plan) => this.fetchContactSource(plan, accessToken)),
    );
    const lists = Object.freeze(
      results.map((r) => r.list).filter((list): list is ContactList => list !== null),
    );
    const nowMs = this.now().getTime();
    const expiresAtMs = Math.min(...results.map((r) => r.expiresAtMs));
    if (expiresAtMs > nowMs) {
      this.contactsCache.set(cacheKey, { value: lists, expiresAtMs });
    } else {
      this.contactsCache.delete(cacheKey);
    }
    return lists;
  }

  private async fetchContactSource(
    plan: ContactSourcePlan,
    accessToken: string,
  ): Promise<FetchedContactSource> {
    const first = await this.getContactPage(
      `${ESI_BASE_URL}${plan.path}`,
      accessToken,
      plan.skipOnAuthError,
      plan.source,
    );
    if (first.skipped) {
      return { list: null, expiresAtMs: first.expiresAtMs };
    }

    let expiresAtMs = first.expiresAtMs;
    const rawEntries = [...first.entries];
    const totalPages = parsePageCount(first.headers.get("x-pages"));

    for (let page = 2; page <= totalPages; page += 1) {
      const next = await this.getContactPage(
        `${ESI_BASE_URL}${plan.path}?page=${String(page)}`,
        accessToken,
        plan.skipOnAuthError,
        plan.source,
      );
      if (next.skipped) {
        return { list: null, expiresAtMs: Math.min(expiresAtMs, next.expiresAtMs) };
      }
      expiresAtMs = Math.min(expiresAtMs, next.expiresAtMs);
      rawEntries.push(...next.entries);
    }

    // Deduplicate across pages in case a contact shifted page boundaries during pagination.
    const deduped = new Map<string, ContactEntryInput>();
    for (const entry of rawEntries) {
      if (!isContactTargetKind(entry.contact_type)) continue;
      const key = `${entry.contact_type}:${String(entry.contact_id)}`;
      deduped.set(key, {
        targetKind: entry.contact_type,
        targetId: entry.contact_id,
        standing: entry.standing,
      });
    }

    return {
      list: createContactList(plan.source, [...deduped.values()]),
      expiresAtMs,
    };
  }

  private async getContactPage(
    url: string,
    accessToken: string,
    skipOnAuthError: boolean,
    source: StandingSource,
  ): Promise<
    | { readonly skipped: true; readonly expiresAtMs: number }
    | {
        readonly skipped: false;
        readonly entries: readonly z.infer<typeof esiContactSchema>[];
        readonly headers: Headers;
        readonly expiresAtMs: number;
      }
  > {
    const response = await this.request(url, accessToken);
    if (skipOnAuthError && (response.status === 401 || response.status === 403)) {
      // Drain/cancel the body so the underlying connection can be reused cleanly.
      await response.body?.cancel();
      // Never log the access token; only the source, URL, and status go to the warning.
      console.warn(
        `Skipping ${source} contacts: ESI answered ${String(response.status)} at ${url}`,
      );
      return {
        skipped: true,
        expiresAtMs: parseExpiresMs(
          response.headers.get("expires"),
          this.now().getTime(),
          DEFAULT_CONTACTS_CACHE_TTL_MS,
        ),
      };
    }
    const { json, headers } = await this.readJsonResponse(url, response);
    return {
      skipped: false,
      entries: esiContactListSchema.parse(json),
      headers,
      expiresAtMs: parseExpiresMs(
        headers.get("expires"),
        this.now().getTime(),
        DEFAULT_CONTACTS_CACHE_TTL_MS,
      ),
    };
  }

  private async getJson(url: string, accessToken?: string): Promise<JsonResponse> {
    const response = await this.request(url, accessToken);
    return this.readJsonResponse(url, response);
  }

  private request(url: string, accessToken?: string): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    };
    if (accessToken !== undefined) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    return this.fetchFn(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  private async readJsonResponse(url: string, response: Response): Promise<JsonResponse> {
    const text = await response.text();
    if (!response.ok) {
      const parsed = esiErrorBodySchema.safeParse(safeJson(text));
      const detail = parsed.success ? ` (${parsed.data.error})` : "";
      throw new EsiDiplomacyError(
        `ESI answered ${String(response.status)}${detail} at ${url}`,
        response.status,
      );
    }
    return { json: JSON.parse(text), headers: response.headers };
  }
}

function contactCacheKey(input: FetchContactsInput): string {
  const granted = new Set(input.scopes);
  const sortedScopes = CONTACT_SCOPES.filter((scope) => granted.has(scope)).sort();
  return [
    String(input.characterId),
    String(input.affiliation.corporationId ?? ""),
    String(input.affiliation.allianceId ?? ""),
    sortedScopes.join(","),
  ].join("|");
}

function parseExpiresMs(header: string | null, nowMs: number, fallbackTtlMs: number): number {
  if (header !== null) {
    const parsed = Date.parse(header);
    if (Number.isFinite(parsed)) return parsed;
  }
  return nowMs + fallbackTtlMs;
}

function parsePageCount(header: string | null): number {
  if (header === null) return 1;
  const trimmed = header.trim();
  if (!/^[1-9][0-9]*$/.test(trimmed)) return 1;
  return Math.min(Number.parseInt(trimmed, 10), ESI_CONTACTS_MAX_PAGES);
}

function isContactTargetKind(value: string): value is ContactTargetKind {
  return PLAYER_CONTACT_TYPES.has(value);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const ESI_DIPLOMACY_CLIENT_TOKEN = createToken<EsiDiplomacyClient>(
  "diplomacy.EsiDiplomacyClient",
);
