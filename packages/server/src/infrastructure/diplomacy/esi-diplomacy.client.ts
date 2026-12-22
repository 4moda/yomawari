import { z } from "zod";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
  type ContactSourceOutcome,
  type ContactsFetchResult,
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
  type ContactTargetKind,
} from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import {
  createSovereignty,
  type Sovereignty,
} from "@yomawari/shared/domain/diplomacy/sovereignty.entity";
import type { ViewerAffiliation } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import type { StandingSource } from "@yomawari/shared/domain/diplomacy/standing.value";
import {
  deleteExpired,
  ESI_COMPATIBILITY_DATE,
  ESI_ORIGIN,
  ESI_TIMEOUT_MS,
  ESI_USER_AGENT,
} from "../esi/esi-defaults.client";

/** Base URL for CCP's EVE Swagger Interface (ESI). */
export const ESI_BASE_URL = "https://esi.evetech.net/latest";

/** Defensive cap on paginated contact fetches so a bogus `X-Pages` header cannot loop forever. */
export const ESI_CONTACTS_MAX_PAGES = 20;

const DEFAULT_PUBLIC_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_CONTACTS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const CONTACT_SCOPES = [
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
  ESI_SCOPE_ALLIANCE_CONTACTS,
] as const;

const PLAYER_CONTACT_TYPES = new Set<string>(["character", "corporation", "alliance"]);

const ownerIdSchema = z.number().int().positive();
/** Each claim has exactly one of these keys. Anything else means that ESI changed its answer. */
const claimSchema = z.union([
  z.object({ alliance: z.object({ alliance_id: ownerIdSchema, corporation_id: ownerIdSchema }) }),
  z.object({ faction: z.object({ faction_id: ownerIdSchema }) }),
  z.object({ unclaimed: z.literal(true) }),
]);
const sovereigntySystemsSchema = z.object({
  solar_systems: z.array(z.object({ solar_system_id: ownerIdSchema, claim: claimSchema })),
});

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
}

interface FetchedContactSource {
  readonly source: StandingSource;
  readonly outcome: ContactSourceOutcome;
  readonly expiresAtMs: number;
}

const NOT_REQUESTED_OUTCOME: ContactSourceOutcome = Object.freeze({ status: "notRequested" });
const FORBIDDEN_OUTCOME: ContactSourceOutcome = Object.freeze({ status: "forbidden" });
const ALL_NOT_REQUESTED: ContactsFetchResult = Object.freeze({
  character: NOT_REQUESTED_OUTCOME,
  corporation: NOT_REQUESTED_OUTCOME,
  alliance: NOT_REQUESTED_OUTCOME,
});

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

  private readonly contactsCache = new Map<string, CacheEntry<ContactsFetchResult>>();
  private readonly contactsInFlight = new Map<string, Promise<ContactsFetchResult>>();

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

  fetchContacts(input: FetchContactsInput): Promise<ContactsFetchResult> {
    const plans = this.buildContactPlans(input);
    if (plans.length === 0) {
      return Promise.resolve(ALL_NOT_REQUESTED);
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
    const { json, headers } = await this.getJson(`${ESI_ORIGIN}/sovereignty/systems`);
    const { solar_systems: entries } = sovereigntySystemsSchema.parse(json);
    const value = Object.freeze(
      entries.map(({ solar_system_id, claim }) =>
        createSovereignty({
          systemId: solar_system_id,
          allianceId: "alliance" in claim ? claim.alliance.alliance_id : null,
          corporationId: "alliance" in claim ? claim.alliance.corporation_id : null,
          factionId: "faction" in claim ? claim.faction.faction_id : null,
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
    deleteExpired(this.affiliationCache, nowMs);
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
      });
    }
    if (granted.has(ESI_SCOPE_CORP_CONTACTS) && input.affiliation.corporationId !== null) {
      plans.push({
        source: "corporation",
        path: `/corporations/${String(input.affiliation.corporationId)}/contacts/`,
      });
    }
    if (granted.has(ESI_SCOPE_ALLIANCE_CONTACTS) && input.affiliation.allianceId !== null) {
      plans.push({
        source: "alliance",
        path: `/alliances/${String(input.affiliation.allianceId)}/contacts/`,
      });
    }
    return plans;
  }

  private async loadContacts(
    plans: readonly ContactSourcePlan[],
    accessToken: string,
    cacheKey: string,
  ): Promise<ContactsFetchResult> {
    const results = await Promise.all(
      plans.map((plan) => this.fetchContactSource(plan, accessToken)),
    );
    const bySource = new Map(results.map((r) => [r.source, r.outcome]));
    const result: ContactsFetchResult = Object.freeze({
      character: bySource.get("character") ?? NOT_REQUESTED_OUTCOME,
      corporation: bySource.get("corporation") ?? NOT_REQUESTED_OUTCOME,
      alliance: bySource.get("alliance") ?? NOT_REQUESTED_OUTCOME,
    });
    const nowMs = this.now().getTime();
    const expiresAtMs = Math.min(...results.map((r) => r.expiresAtMs));
    deleteExpired(this.contactsCache, nowMs);
    // Do not cache personal auth errors so a refreshed or re-consented token recovers immediately.
    if (result.character.status !== "forbidden" && expiresAtMs > nowMs) {
      this.contactsCache.set(cacheKey, { value: result, expiresAtMs });
    } else {
      this.contactsCache.delete(cacheKey);
    }
    return result;
  }

  private async fetchContactSource(
    plan: ContactSourcePlan,
    accessToken: string,
  ): Promise<FetchedContactSource> {
    const first = await this.getContactPage(
      `${ESI_BASE_URL}${plan.path}`,
      accessToken,
      plan.source,
    );
    if (first.forbidden) {
      return { source: plan.source, outcome: FORBIDDEN_OUTCOME, expiresAtMs: first.expiresAtMs };
    }

    let expiresAtMs = first.expiresAtMs;
    const rawEntries = [...first.entries];
    const totalPages = parsePageCount(first.headers.get("x-pages"));

    for (let page = 2; page <= totalPages; page += 1) {
      const next = await this.getContactPage(
        `${ESI_BASE_URL}${plan.path}?page=${String(page)}`,
        accessToken,
        plan.source,
      );
      if (next.forbidden) {
        return {
          source: plan.source,
          outcome: FORBIDDEN_OUTCOME,
          expiresAtMs: Math.min(expiresAtMs, next.expiresAtMs),
        };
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
      source: plan.source,
      outcome: Object.freeze({
        status: "loaded",
        list: createContactList(plan.source, [...deduped.values()]),
      }),
      expiresAtMs,
    };
  }

  private async getContactPage(
    url: string,
    accessToken: string,
    source: StandingSource,
  ): Promise<
    | { readonly forbidden: true; readonly expiresAtMs: number }
    | {
        readonly forbidden: false;
        readonly entries: readonly z.infer<typeof esiContactSchema>[];
        readonly headers: Headers;
        readonly expiresAtMs: number;
      }
  > {
    const response = await this.request(url, accessToken);
    if (response.status === 401 || response.status === 403) {
      // Drain/cancel the body so the underlying connection can be reused cleanly.
      await response.body?.cancel();
      // Never log the access token; only the source, URL, and status go to the warning.
      console.warn(
        `Contacts source ${source} forbidden: ESI answered ${String(response.status)} at ${url}`,
      );
      return {
        forbidden: true,
        expiresAtMs: parseExpiresMs(
          response.headers.get("expires"),
          this.now().getTime(),
          DEFAULT_CONTACTS_CACHE_TTL_MS,
        ),
      };
    }
    const { json, headers } = await this.readJsonResponse(url, response);
    return {
      forbidden: false,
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
      "User-Agent": ESI_USER_AGENT,
    };
    // `/latest` routes keep their own version.
    if (!url.startsWith(ESI_BASE_URL)) headers["X-Compatibility-Date"] = ESI_COMPATIBILITY_DATE;
    if (accessToken !== undefined) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    return this.fetchFn(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(ESI_TIMEOUT_MS),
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
