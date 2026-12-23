import { loadViewerStandingFor } from "./system-kills.client";

export type VerifiedKillmailSession = {
  readonly characterId: number;
  readonly key: string;
  readonly createdAt: string;
  readonly expiresAt: number;
};
export type OnVerifiedKillmailSession = (proof: VerifiedKillmailSession) => () => void;

export type ViewerStanding = Awaited<ReturnType<typeof loadViewerStandingFor>>;

export const NEUTRAL_STANDING: ViewerStanding = {
  characterId: undefined,
  affiliation: { corporationId: null, allianceId: null },
  lists: [],
  personalized: false,
};
export const STANDING_MAX_AGE_MS = 24 * 60 * 60_000;
/** A cold cloud read of ESI contacts can take over 6 seconds. */
const READ_TIMEOUT_MS = 20_000;
/** Kill alerts need the standing, and one connection can last 2 hours. */
const RETRY_MS = [30_000, 60_000] as const;

/** One tab's full standing, readable only with its current authenticated socket proof. */
export class LocalStandingClient {
  private generation = 0;
  private characterId: number | null = null;
  private createdAt: string | null = null;
  private proof: VerifiedKillmailSession | null = null;
  private cached: { key: string; until: number; value: ViewerStanding } | null = null;
  private pending: AbortController | null = null;
  private expiry: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private revision = 0;
  /** The first read since the login is still to end. */
  private first = true;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  setSession(characterId: number | null, createdAt: string | null): void {
    this.generation++;
    this.characterId = characterId;
    this.createdAt = createdAt;
    this.cached = null;
    this.first = true;
    this.detach();
  }

  readonly subscribe = (notify: () => void): (() => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  readonly getRevision = (): number => this.revision;

  private changed(): void {
    this.revision++;
    for (const notify of this.listeners) notify();
  }

  private detach(): void {
    const wasActive = this.proof !== null;
    this.proof = null;
    this.pending?.abort();
    this.pending = null;
    clearTimeout(this.expiry);
    clearTimeout(this.retry);
    if (wasActive) this.changed();
  }

  watchSocket(): OnVerifiedKillmailSession {
    const generation = this.generation;
    return (proof) => {
      if (
        generation !== this.generation ||
        proof.createdAt !== this.createdAt ||
        proof.characterId !== this.characterId ||
        proof.expiresAt <= Date.now()
      )
        return () => undefined;
      this.detach();
      if (this.cached?.key !== proof.key) this.cached = null;
      this.proof = proof;
      // Existing authorization deadline, not a standing refresh timer.
      const expire = () => {
        const remaining = proof.expiresAt - Date.now();
        if (remaining <= 0) {
          this.cached = null;
          this.detach();
        } else {
          this.expiry = setTimeout(expire, Math.min(remaining, 2_147_483_647));
        }
      };
      expire();
      this.changed();
      if (this.proof === proof && this.read(proof.characterId) === null) void this.load(proof);
      return () => {
        if (this.proof === proof) this.detach();
      };
    };
  }

  /** Pure lookup. Display ticks and expiry never initiate a request. */
  read(characterId: number, displayedAt = 0): ViewerStanding | null {
    const now = Math.max(Date.now(), displayedAt);
    return this.proof?.characterId === characterId &&
      this.proof.expiresAt > now &&
      this.cached?.key === this.proof.key &&
      this.cached.until > now
      ? this.cached.value
      : null;
  }

  current(): ViewerStanding | null {
    return this.characterId === null ? null : this.read(this.characterId);
  }

  /** Whether nothing was read yet only because the first read has not ended. */
  loading(): boolean {
    return this.first;
  }

  private async load(proof: VerifiedKillmailSession, attempt = 0): Promise<void> {
    const request = new AbortController();
    this.pending = request;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(READ_TIMEOUT_MS)]);
    const failure = { unauthorized: false };
    const fetchVerified: typeof fetch = async (...args) => {
      signal.throwIfAborted();
      if (this.proof !== proof || failure.unauthorized || proof.expiresAt <= Date.now())
        throw new Error("Standing session unavailable");
      const response = await this.fetchFn(...args);
      if (response.status === 401) failure.unauthorized = true;
      return response;
    };
    const value = await loadViewerStandingFor(fetchVerified, proof.characterId, signal);
    if (this.pending !== request || this.proof !== proof || request.signal.aborted) return;
    this.pending = null;
    this.first = false;
    if (failure.unauthorized) {
      this.cached = null;
      this.detach();
      return;
    }
    // Only a complete authorized pair can survive a reconnect. Partial/failure stays neutral.
    if (!signal.aborted && value.personalized && proof.expiresAt > Date.now()) {
      this.cached = {
        key: proof.key,
        until: Math.min(proof.expiresAt, Date.now() + STANDING_MAX_AGE_MS),
        value,
      };
      this.changed();
      return;
    }
    const delay = RETRY_MS[attempt];
    if (delay !== undefined)
      this.retry = setTimeout(() => void this.load(proof, attempt + 1), delay);
  }
}
